import { signal } from '@angular/core';
import {
  CHUNK_SIZE,
  ReceivedWebrtcFile,
  WebrtcFileEnd,
  WebrtcFileMeta,
  sendFileOverChannel,
  sha256Hex,
} from './webrtc-session';

const RELAY_URL_STORAGE_KEY = 'omnishare-relay-url';
/**
 * Public signaling/relay used by static hosts (e.g. GitHub Pages) that cannot
 * run a WebSocket server themselves. Deploy server/relay-server.mjs with the
 * included render.yaml (free Render web service) and update this constant if
 * you host your own relay instead.
 */
export const PUBLIC_RELAY_WS_URL = 'wss://omnishare-relay.onrender.com/ws';
const P2P_FALLBACK_TIMEOUT_MS = 4500;
const WS_HIGH_WATER = 512 * 1024;
const RELAY_WARMUP_TIMEOUT_MS = 75_000;
const RELAY_COLD_START_HINT_MS = 2500;
const RELAY_RETRY_DELAY_MS = 8_000;
const MAX_RELAY_ATTEMPTS = 2;

export type LiveRoomStatus =
  | 'idle'
  | 'connecting-server'
  | 'waiting-peer'
  | 'negotiating'
  | 'transferring'
  | 'verifying'
  | 'complete'
  | 'error';

export type ActiveTransportMode = 'none' | 'p2p' | 'relay';

export function getDefaultRelayUrl(): string {
  if (typeof window === 'undefined') {
    return 'ws://localhost:8787/ws';
  }
  const saved = window.localStorage.getItem(RELAY_URL_STORAGE_KEY);
  if (saved && saved.trim()) {
    return saved.trim();
  }
  if (
    PUBLIC_RELAY_WS_URL &&
    window.location.hostname !== 'localhost' &&
    window.location.hostname !== '127.0.0.1' &&
    !window.location.hostname.endsWith('.devtunnels.ms')
  ) {
    return PUBLIC_RELAY_WS_URL;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

export function saveRelayUrl(url: string): void {
  if (typeof window === 'undefined') {
    return;
  }
  const trimmed = url.trim();
  if (!trimmed) {
    window.localStorage.removeItem(RELAY_URL_STORAGE_KEY);
    return;
  }
  window.localStorage.setItem(RELAY_URL_STORAGE_KEY, trimmed);
}

export async function generateEcdhKeyPair(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveKey']);
}

export async function exportEcdhPublicKey(key: CryptoKey): Promise<JsonWebKey> {
  return crypto.subtle.exportKey('jwk', key);
}

export async function deriveAesGcmKey(privateKey: CryptoKey, peerJwk: JsonWebKey): Promise<CryptoKey> {
  const peerKey = await crypto.subtle.importKey(
    'jwk',
    peerJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  return crypto.subtle.deriveKey(
    { name: 'ECDH', public: peerKey },
    privateKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptRelayChunk(key: CryptoKey, plain: ArrayBuffer): Promise<Uint8Array<ArrayBuffer>> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain);
  const out = new Uint8Array(12 + cipher.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(cipher), 12);
  return out;
}

export async function decryptRelayChunk(key: CryptoKey, packet: ArrayBuffer): Promise<Uint8Array> {
  const bytes = new Uint8Array(packet);
  if (bytes.byteLength < 13) {
    throw new Error('Encrypted relay chunk is too short.');
  }
  const iv = bytes.subarray(0, 12);
  const cipher = bytes.subarray(12);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
  return new Uint8Array(plain);
}

export class LiveRoomSession {
  readonly status = signal<LiveRoomStatus>('idle');
  readonly phase = signal('Ready to start a 6-digit room');
  readonly roomCode = signal('');
  readonly transport = signal<ActiveTransportMode>('none');
  readonly progress = signal(0);
  readonly bytesTransferred = signal(0);
  readonly totalBytes = signal(0);
  readonly speedMbps = signal<number | null>(null);
  readonly currentFileName = signal('');
  readonly receivedFiles = signal<ReadonlyArray<ReceivedWebrtcFile>>([]);
  readonly errorMessage = signal('');

  private ws: WebSocket | null = null;
  private wsOpenHandler: (() => void) | null = null;
  private wsMessageHandler: ((event: MessageEvent) => void) | null = null;
  private wsGeneration = 0;
  private relayAttempt = 0;
  private relayRetryTimerId: number | null = null;
  private pc: RTCPeerConnection | null = null;
  private channel: RTCDataChannel | null = null;
  private queuedFiles: File[] = [];
  private iceServers: RTCIceServer[] = [];
  private ecdhKeys: CryptoKeyPair | null = null;
  private relayAesKey: CryptoKey | null = null;
  private fallbackTimerId: number | null = null;
  private transferStartedAt = 0;
  private relayStarted = false;
  private pendingIce: RTCIceCandidateInit[] = [];

  async createRoom(files: File[], relayUrl: string, iceServers: RTCIceServer[]): Promise<void> {
    if (files.length === 0) {
      throw new Error('Select at least one file or enter a note first.');
    }
    this.reset();
    this.queuedFiles = [...files];
    this.iceServers = iceServers;
    this.totalBytes.set(files.reduce((sum, f) => sum + f.size, 0));
    this.status.set('connecting-server');
    this.phase.set('Connecting to signaling server…');

    this.ecdhKeys = await generateEcdhKeyPair();
    const pubJwk = await exportEcdhPublicKey(this.ecdhKeys.publicKey);

    void this.openWebSocket(
      relayUrl,
      () => this.sendToRelay({ type: 'create-room' }),
      async event => {
        if (typeof event.data !== 'string') {
          return;
        }
        const msg = JSON.parse(event.data) as Record<string, unknown>;
        if (msg['type'] === 'room-created') {
          this.roomCode.set(String(msg['code']));
          this.status.set('waiting-peer');
          this.phase.set('Share this 6-digit code with the receiver.');
        } else if (msg['type'] === 'peer-joined') {
          this.status.set('negotiating');
          this.phase.set('Peer joined — establishing direct P2P or encrypted relay…');
          this.sendToRelay({ type: 'ecdh-pub', jwk: pubJwk });
          await this.startSenderWebrtc();
        } else if (msg['type'] === 'ecdh-pub' && this.ecdhKeys) {
          this.relayAesKey = await deriveAesGcmKey(this.ecdhKeys.privateKey, msg['jwk'] as JsonWebKey);
        } else if (msg['type'] === 'answer' && this.pc) {
          await this.pc.setRemoteDescription({ type: 'answer', sdp: String(msg['sdp']) });
          await this.flushPendingIce();
        } else if (msg['type'] === 'ice' && msg['candidate']) {
          await this.addOrQueueIce(msg['candidate'] as RTCIceCandidateInit);
        } else if (msg['type'] === 'peer-left') {
          if (this.status() !== 'complete') {
            this.fail('Peer left the room before transfer completed.');
          }
        } else if (msg['type'] === 'error') {
          this.fail(String(msg['message'] || 'Signaling error.'));
        }
      },
    );
  }

  async joinRoom(code: string, relayUrl: string, iceServers: RTCIceServer[]): Promise<void> {
    const clean = code.replace(/\D+/g, '');
    if (clean.length !== 6) {
      throw new Error('Enter the 6-digit room code from the sender.');
    }
    this.reset();
    this.iceServers = iceServers;
    this.status.set('connecting-server');
    this.phase.set(`Joining room ${clean}…`);

    this.ecdhKeys = await generateEcdhKeyPair();
    const pubJwk = await exportEcdhPublicKey(this.ecdhKeys.publicKey);

    let activeMeta: WebrtcFileMeta | null = null;
    let activeChunks: Uint8Array[] = [];
    let receivedInFile = 0;
    const completed: ReceivedWebrtcFile[] = [];

    void this.openWebSocket(
      relayUrl,
      () => this.sendToRelay({ type: 'join-room', code: clean }),
      async event => {
        if (typeof event.data !== 'string') {
          if (!activeMeta || !this.relayAesKey) {
            return;
          }
          try {
            const plain = await decryptRelayChunk(this.relayAesKey, event.data as ArrayBuffer);
            activeChunks.push(plain);
            receivedInFile += plain.byteLength;
            this.bytesTransferred.set(receivedInFile);
            this.progress.set(activeMeta.size > 0 ? Math.min(100, (receivedInFile / activeMeta.size) * 100) : 100);
            this.updateSpeed(receivedInFile);
          } catch {
            this.fail('Failed to decrypt relayed chunk.');
          }
          return;
        }

        const msg = JSON.parse(event.data) as Record<string, unknown>;
        if (msg['type'] === 'room-joined') {
          this.roomCode.set(String(msg['code']));
          this.status.set('negotiating');
          this.phase.set('Connected to room — negotiating transport…');
          this.sendToRelay({ type: 'ecdh-pub', jwk: pubJwk });
        } else if (msg['type'] === 'ecdh-pub' && this.ecdhKeys) {
          this.relayAesKey = await deriveAesGcmKey(this.ecdhKeys.privateKey, msg['jwk'] as JsonWebKey);
        } else if (msg['type'] === 'offer') {
          await this.handleOfferOnReceiver(String(msg['sdp']), completed);
        } else if (msg['type'] === 'ice' && msg['candidate']) {
          await this.addOrQueueIce(msg['candidate'] as RTCIceCandidateInit);
        } else if (msg['type'] === 'relay-start') {
          this.closePeerOnly();
          this.transport.set('relay');
          this.status.set('transferring');
          this.transferStartedAt = performance.now();
          this.phase.set('Direct P2P blocked — receiving via E2E-encrypted memory relay…');
        } else if (msg['type'] === 'relay-meta') {
          const meta = msg['meta'] as WebrtcFileMeta;
          activeMeta = meta;
          activeChunks = [];
          receivedInFile = 0;
          this.currentFileName.set(meta.name);
          this.totalBytes.set(meta.size);
          this.bytesTransferred.set(0);
          this.progress.set(0);
          this.phase.set(`Receiving ${meta.name} (${meta.index + 1}/${meta.totalFiles}) via encrypted relay…`);
        } else if (msg['type'] === 'relay-end' && activeMeta) {
          const meta = activeMeta;
          this.status.set('verifying');
          this.phase.set(`Verifying SHA-256 for ${meta.name}…`);
          const blob = new Blob(activeChunks as BlobPart[], { type: meta.mimeType });
          const hash = await sha256Hex(blob);
          if (hash !== meta.sha256) {
            this.fail(`Integrity check failed for ${meta.name}.`);
            return;
          }
          completed.push({ name: meta.name, size: meta.size, mimeType: meta.mimeType, blob, verified: true });
          this.receivedFiles.set([...completed]);
          activeMeta = null;
          activeChunks = [];
          if (meta.index + 1 >= meta.totalFiles) {
            this.progress.set(100);
            this.status.set('complete');
            this.phase.set(`Received & verified ${completed.length} ${completed.length === 1 ? 'item' : 'items'} via encrypted relay.`);
          } else {
            this.status.set('transferring');
          }
        } else if (msg['type'] === 'peer-left') {
          if (this.status() !== 'complete') {
            this.fail('Sender disconnected before the transfer finished.');
          }
        } else if (msg['type'] === 'error') {
          this.fail(String(msg['message'] || 'Room error.'));
        }
      },
    );
  }

  reset(): void {
    this.clearFallbackTimer();
    this.clearRelayRetryTimer();
    this.wsGeneration++;
    this.wsOpenHandler = null;
    this.wsMessageHandler = null;
    this.relayAttempt = 0;
    this.closePeerOnly();
    try {
      this.ws?.close();
    } catch {
      // Ignore close errors.
    }
    this.ws = null;
    this.queuedFiles = [];
    this.ecdhKeys = null;
    this.relayAesKey = null;
    this.relayStarted = false;
    this.pendingIce = [];
    this.transferStartedAt = 0;
    this.status.set('idle');
    this.phase.set('Ready to start a 6-digit room');
    this.roomCode.set('');
    this.transport.set('none');
    this.progress.set(0);
    this.bytesTransferred.set(0);
    this.totalBytes.set(0);
    this.speedMbps.set(null);
    this.currentFileName.set('');
    this.receivedFiles.set([]);
    this.errorMessage.set('');
  }

  /**
   * Pre-warm the relay's /health endpoint before the WebSocket handshake.
   * Free-tier hosts (e.g. Render) spin the service down when idle; an HTTP
   * request wakes it and is held until the service responds, so the
   * subsequent WebSocket connect succeeds on the first try.
   */
  private async openWebSocket(
    relayUrl: string,
    onOpen: () => void,
    onMessage: (event: MessageEvent) => void,
  ): Promise<void> {
    this.wsOpenHandler = onOpen;
    this.wsMessageHandler = onMessage;
    await this.warmUpRelay(relayUrl);
    if (!this.wsOpenHandler || !this.wsMessageHandler) {
      return; // reset() ran while warming up.
    }
    this.spawnRelaySocket(relayUrl);
  }

  private async warmUpRelay(relayUrl: string): Promise<void> {
    this.clearRelayRetryTimer();
    this.relayAttempt = 0;
    const httpUrl = relayUrl.replace(/^wss:/i, 'https:').replace(/^ws:/i, 'http:').replace(/\/ws\/?$/, '/health');
    if (httpUrl === relayUrl) {
      return; // Not a ws:// or wss:// URL with a /ws path — nothing to warm.
    }
    const coldStartTimer = window.setTimeout(() => {
      if (this.status() === 'connecting-server') {
        this.phase.set('Relay may be waking from sleep (free tier) — this can take up to a minute…');
      }
    }, RELAY_COLD_START_HINT_MS);
    try {
      await fetch(httpUrl, { signal: AbortSignal.timeout(RELAY_WARMUP_TIMEOUT_MS) });
    } catch {
      // Ignore — the WebSocket attempt below surfaces the real error.
    } finally {
      window.clearTimeout(coldStartTimer);
    }
  }

  private spawnRelaySocket(relayUrl: string): void {
    this.wsGeneration++;
    const generation = this.wsGeneration;
    try {
      this.ws?.close();
    } catch {
      // Ignore close errors.
    }
    const ws = new WebSocket(relayUrl);
    this.ws = ws;
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      if (generation !== this.wsGeneration) {
        return;
      }
      this.relayAttempt = 0;
      this.wsOpenHandler?.();
    };
    ws.onmessage = event => {
      if (generation !== this.wsGeneration) {
        return;
      }
      this.wsMessageHandler?.(event);
    };
    ws.onerror = () => {
      if (generation !== this.wsGeneration) {
        return;
      }
      this.handleRelaySocketError(relayUrl);
    };
    ws.onclose = () => {
      if (generation !== this.wsGeneration) {
        return;
      }
      const s = this.status();
      const needsSignaling =
        s === 'waiting-peer' ||
        s === 'negotiating' ||
        ((s === 'transferring' || s === 'verifying') && this.transport() === 'relay');
      if (needsSignaling) {
        this.fail('Signaling/relay connection was lost — please retry the transfer.');
      }
    };
  }

  private handleRelaySocketError(relayUrl: string): void {
    if (this.status() !== 'connecting-server') {
      return; // Mid-session drops surface via peer-left / transfer error paths.
    }
    if (this.relayAttempt >= MAX_RELAY_ATTEMPTS) {
      void this.diagnoseAndFail(relayUrl);
      return;
    }
    this.relayAttempt++;
    this.phase.set(`Relay handshake failed — retrying (${this.relayAttempt}/${MAX_RELAY_ATTEMPTS})…`);
    this.clearRelayRetryTimer();
    this.relayRetryTimerId = window.setTimeout(() => {
      this.relayRetryTimerId = null;
      if (this.wsOpenHandler && this.status() === 'connecting-server') {
        this.spawnRelaySocket(relayUrl);
      }
    }, RELAY_RETRY_DELAY_MS);
  }

  private async diagnoseAndFail(relayUrl: string): Promise<void> {
    if (
      typeof window !== 'undefined' &&
      window.location.hostname.endsWith('.github.io') &&
      relayUrl.includes(window.location.host)
    ) {
      this.fail(
        'GitHub Pages serves the app but cannot host a WebSocket relay. The built-in public relay is used by default — open Server / TURN and set a wss:// relay URL (deploy server/relay-server.mjs with render.yaml), or use Serverless Code / Optical Share.',
      );
      return;
    }
    let relayHost = relayUrl;
    try {
      relayHost = new URL(relayUrl).host;
    } catch {
      // Keep the raw URL as the host label.
    }
    const isLocalRelay =
      /localhost|127\.0\.0\.1/.test(relayUrl) ||
      (typeof window !== 'undefined' && relayHost === window.location.host);
    let hint = `Unable to connect to the signaling/relay server at ${relayUrl}.`;
    try {
      const httpUrl = relayUrl.replace(/^wss:/i, 'https:').replace(/^ws:/i, 'http:').replace(/\/ws\/?$/, '/health');
      const res = await fetch(httpUrl, { signal: AbortSignal.timeout(8000) });
      const text = await res.text();
      if (res.ok && text.includes('"activeRooms"')) {
        hint = `Relay /health is reachable, but the WebSocket upgrade to ${relayUrl} was blocked by the tunnel/proxy. Forward port 8787 directly or use a WSS tunnel pointing to port 8787.`;
      } else if (relayHost.endsWith('.onrender.com')) {
        hint = `The public relay at ${relayHost} is not responding. Free Render services sleep when idle and take up to ~1 minute to wake — wait a moment and try again, or deploy your own relay from render.yaml and set its URL under Server / TURN.`;
      } else if (isLocalRelay && res.status >= 500) {
        hint = `Dev proxy is active, but the relay server on port 8787 is not running. Start it with "npm run relay" (or restart with "npm start").`;
      } else if (isLocalRelay && text.toLowerCase().includes('<!doctype')) {
        hint = `Port is still running an older ng serve without proxy.conf.json (returned index.html for /health). Stop it with Ctrl+C and run "npm start", or forward port 8787 with "npm run relay".`;
      } else if (isLocalRelay) {
        hint = `Dev server at ${httpUrl} is not proxying /ws yet (returned ${res.status}). Restart your server with "npm start" so proxy.conf.json and the relay start together.`;
      } else {
        hint = `${relayHost} answered (${res.status}) but is not an OmniShare relay. Check the relay URL under Server / TURN — it must run server/relay-server.mjs with a /ws WebSocket endpoint.`;
      }
    } catch {
      hint = `Unable to reach ${relayUrl}. For the public relay, wait ~1 minute for the free tier to wake and retry; for local use, run "npm start" (or "npm run relay").`;
    }
    this.fail(hint);
  }

  private sendToRelay(msg: Record<string, unknown>): void {
    const ws = this.ws;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }

  private async startSenderWebrtc(): Promise<void> {
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    this.pc = pc;
    this.pendingIce = [];

    const channel = pc.createDataChannel('omnishare-data', { ordered: true });
    channel.binaryType = 'arraybuffer';
    this.channel = channel;

    this.fallbackTimerId = window.setTimeout(() => {
      if (!this.relayStarted && this.transport() !== 'p2p' && this.status() === 'negotiating') {
        void this.startRelayStream();
      }
    }, P2P_FALLBACK_TIMEOUT_MS);

    pc.onicecandidate = event => {
      if (event.candidate && this.ws?.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'ice', candidate: event.candidate.toJSON() }));
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' && !this.relayStarted && this.transport() !== 'p2p') {
        void this.startRelayStream();
      }
    };

    channel.onopen = () => {
      if (this.relayStarted) {
        return;
      }
      this.clearFallbackTimer();
      this.transport.set('p2p');
      void this.streamViaP2p(channel);
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    this.sendToRelay({ type: 'offer', sdp: offer.sdp });
  }

  private async handleOfferOnReceiver(sdp: string, completed: ReceivedWebrtcFile[]): Promise<void> {
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    this.pc = pc;
    this.pendingIce = [];

    let activeMeta: WebrtcFileMeta | null = null;
    let activeChunks: Uint8Array[] = [];
    let receivedInFile = 0;

    pc.onicecandidate = event => {
      if (event.candidate && this.ws?.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'ice', candidate: event.candidate.toJSON() }));
      }
    };

    pc.ondatachannel = event => {
      const channel = event.channel;
      channel.binaryType = 'arraybuffer';
      this.channel = channel;

      channel.onopen = () => {
        if (this.transport() === 'relay') {
          return;
        }
        this.transport.set('p2p');
        this.status.set('transferring');
        this.transferStartedAt = performance.now();
        this.phase.set('Direct P2P connected — receiving stream…');
      };

      channel.onmessage = async msg => {
        if (typeof msg.data === 'string') {
          const parsed = JSON.parse(msg.data) as WebrtcFileMeta | WebrtcFileEnd;
          if (parsed.type === 'file-meta') {
            activeMeta = parsed;
            activeChunks = [];
            receivedInFile = 0;
            this.currentFileName.set(parsed.name);
            this.totalBytes.set(parsed.size);
            this.bytesTransferred.set(0);
            this.progress.set(0);
            this.phase.set(`Receiving ${parsed.name} (${parsed.index + 1}/${parsed.totalFiles}) via P2P…`);
          } else if (parsed.type === 'file-end' && activeMeta) {
            const meta = activeMeta;
            this.status.set('verifying');
            this.phase.set(`Verifying SHA-256 for ${meta.name}…`);
            const blob = new Blob(activeChunks as BlobPart[], { type: meta.mimeType });
            const hash = await sha256Hex(blob);
            if (hash !== meta.sha256) {
              this.fail(`Integrity check failed for ${meta.name}.`);
              return;
            }
            completed.push({ name: meta.name, size: meta.size, mimeType: meta.mimeType, blob, verified: true });
            this.receivedFiles.set([...completed]);
            activeMeta = null;
            activeChunks = [];
            if (meta.index + 1 >= meta.totalFiles) {
              this.progress.set(100);
              this.status.set('complete');
              this.phase.set(`Received & verified ${completed.length} ${completed.length === 1 ? 'item' : 'items'} via direct P2P.`);
            } else {
              this.status.set('transferring');
            }
          }
          return;
        }

        if (!activeMeta) {
          return;
        }
        const chunk = new Uint8Array(msg.data as ArrayBuffer);
        activeChunks.push(chunk);
        receivedInFile += chunk.byteLength;
        this.bytesTransferred.set(receivedInFile);
        this.progress.set(activeMeta.size > 0 ? Math.min(100, (receivedInFile / activeMeta.size) * 100) : 100);
        this.updateSpeed(receivedInFile);
      };
    };

    await pc.setRemoteDescription({ type: 'offer', sdp });
    await this.flushPendingIce();
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    this.sendToRelay({ type: 'answer', sdp: answer.sdp });
  }

  private async streamViaP2p(channel: RTCDataChannel): Promise<void> {
    this.status.set('transferring');
    this.transferStartedAt = performance.now();
    const files = this.queuedFiles;
    const totalAll = files.reduce((sum, f) => sum + f.size, 0);
    let sentBefore = 0;

    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        this.currentFileName.set(file.name);
        this.phase.set(`Streaming ${file.name} (${i + 1}/${files.length}) via direct P2P…`);
        await sendFileOverChannel(channel, file, i, files.length, sentInFile => {
          const totalSent = sentBefore + sentInFile;
          this.bytesTransferred.set(totalSent);
          this.progress.set(totalAll > 0 ? Math.min(100, (totalSent / totalAll) * 100) : 100);
          this.updateSpeed(totalSent);
        });
        sentBefore += file.size;
      }
      this.progress.set(100);
      this.status.set('complete');
      this.phase.set(`Sent ${files.length} ${files.length === 1 ? 'item' : 'items'} via direct P2P.`);
    } catch (error) {
      this.fail(error instanceof Error ? error.message : 'P2P stream failed.');
    }
  }

  private async startRelayStream(): Promise<void> {
    if (this.relayStarted || this.transport() === 'p2p') {
      return;
    }
    this.relayStarted = true;
    this.clearFallbackTimer();
    this.closePeerOnly();

    if (!this.relayAesKey) {
      this.fail('E2E encryption key exchange did not complete.');
      return;
    }

    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      this.fail('Relay connection was lost before the transfer could start.');
      return;
    }

    this.transport.set('relay');
    this.status.set('transferring');
    this.transferStartedAt = performance.now();
    this.phase.set('Direct P2P blocked — streaming via E2E-encrypted memory relay…');
    this.sendToRelay({ type: 'relay-start' });

    const files = this.queuedFiles;
    const totalAll = files.reduce((sum, f) => sum + f.size, 0);
    let sentBefore = 0;

    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        this.currentFileName.set(file.name);
        this.phase.set(`Relaying ${file.name} (${i + 1}/${files.length})…`);
        const hash = await sha256Hex(file);
        const meta: WebrtcFileMeta = {
          type: 'file-meta',
          index: i,
          totalFiles: files.length,
          name: file.name,
          size: file.size,
          mimeType: file.type || 'application/octet-stream',
          sha256: hash,
        };
        this.sendToRelay({ type: 'relay-meta', meta });

        let offset = 0;
        while (offset < file.size) {
          if (ws.readyState !== WebSocket.OPEN) {
            throw new Error('Relay connection closed during transfer.');
          }
          while (ws.bufferedAmount > WS_HIGH_WATER) {
            await new Promise(resolve => window.setTimeout(resolve, 20));
          }
          const slice = file.slice(offset, Math.min(file.size, offset + CHUNK_SIZE));
          const plain = await slice.arrayBuffer();
          const encrypted = await encryptRelayChunk(this.relayAesKey, plain);
          ws.send(encrypted);
          offset += plain.byteLength;
          const totalSent = sentBefore + offset;
          this.bytesTransferred.set(totalSent);
          this.progress.set(totalAll > 0 ? Math.min(100, (totalSent / totalAll) * 100) : 100);
          this.updateSpeed(totalSent);
        }

        this.sendToRelay({ type: 'relay-end', index: i });
        sentBefore += file.size;
      }
      this.progress.set(100);
      this.status.set('complete');
      this.phase.set(`Sent ${files.length} ${files.length === 1 ? 'item' : 'items'} via encrypted relay.`);
    } catch (error) {
      this.fail(error instanceof Error ? error.message : 'Encrypted relay transfer failed.');
    }
  }

  private async addOrQueueIce(candidate: RTCIceCandidateInit): Promise<void> {
    if (!this.pc || !this.pc.remoteDescription) {
      this.pendingIce.push(candidate);
      return;
    }
    try {
      await this.pc.addIceCandidate(candidate);
    } catch {
      // Ignore stale ICE candidates if relay already took over.
    }
  }

  private async flushPendingIce(): Promise<void> {
    if (!this.pc || !this.pc.remoteDescription) {
      return;
    }
    for (const c of this.pendingIce) {
      try {
        await this.pc.addIceCandidate(c);
      } catch {
        // Ignore stale candidates.
      }
    }
    this.pendingIce = [];
  }

  private clearFallbackTimer(): void {
    if (this.fallbackTimerId !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.fallbackTimerId);
    }
    this.fallbackTimerId = null;
  }

  private clearRelayRetryTimer(): void {
    if (this.relayRetryTimerId !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.relayRetryTimerId);
    }
    this.relayRetryTimerId = null;
  }

  private closePeerOnly(): void {
    try {
      this.channel?.close();
    } catch {
      // Ignore close errors.
    }
    try {
      this.pc?.close();
    } catch {
      // Ignore close errors.
    }
    this.channel = null;
    this.pc = null;
  }

  private updateSpeed(bytes: number): void {
    const seconds = (performance.now() - this.transferStartedAt) / 1000;
    if (seconds >= 0.35 && bytes > 0) {
      this.speedMbps.set(Math.round(((bytes * 8) / 1_000_000 / seconds) * 10) / 10);
    }
  }

  private fail(message: string): void {
    this.clearFallbackTimer();
    this.clearRelayRetryTimer();
    this.closePeerOnly();
    this.errorMessage.set(message);
    this.status.set('error');
    this.phase.set('Transfer failed');
  }
}
