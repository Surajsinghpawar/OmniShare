import { signal } from '@angular/core';

export type WebrtcRole = 'send' | 'receive';

export type WebrtcStatus =
  | 'idle'
  | 'gathering'
  | 'waiting-answer'
  | 'connecting'
  | 'connected'
  | 'transferring'
  | 'verifying'
  | 'complete'
  | 'error';

export interface WebrtcSignalPayload {
  readonly v: 1;
  readonly kind: 'offer' | 'answer';
  readonly sdp: string;
}

export interface WebrtcFileMeta {
  readonly type: 'file-meta';
  readonly index: number;
  readonly totalFiles: number;
  readonly name: string;
  readonly size: number;
  readonly mimeType: string;
  readonly sha256: string;
}

export interface WebrtcFileEnd {
  readonly type: 'file-end';
  readonly index: number;
}

export type WebrtcControlMessage = WebrtcFileMeta | WebrtcFileEnd;

export interface ReceivedWebrtcFile {
  readonly name: string;
  readonly size: number;
  readonly mimeType: string;
  readonly blob: Blob;
  readonly verified: boolean;
}

export interface IceCandidateSummary {
  readonly hostIp: number;
  readonly hostIps: ReadonlyArray<string>;
  readonly mdns: number;
  readonly srflx: number;
  readonly relay: number;
  readonly total: number;
}

export interface TurnServerConfig {
  readonly urls: string;
  readonly username: string;
  readonly credential: string;
}

export const DEFAULT_STUN_SERVERS: ReadonlyArray<RTCIceServer> = [
  {
    urls: [
      'stun:stun.l.google.com:19302',
      'stun:stun1.l.google.com:19302',
      'stun:stun.cloudflare.com:3478',
    ],
  },
];

const TURN_STORAGE_KEY = 'omnishare-turn-config';
export const TOKEN_PREFIX = 'osrtc1:';
export const CHUNK_SIZE = 64 * 1024;
const BUFFER_HIGH_WATER = 512 * 1024;
const ICE_GATHER_TIMEOUT_MS = 2500;

export function buildIceServers(useStun: boolean, turn?: TurnServerConfig | null): RTCIceServer[] {
  const servers: RTCIceServer[] = [];
  if (useStun) {
    servers.push(...DEFAULT_STUN_SERVERS);
  }
  const url = turn?.urls.trim();
  if (url) {
    const entry: RTCIceServer = { urls: url };
    if (turn?.username.trim()) {
      entry.username = turn.username.trim();
    }
    if (turn?.credential) {
      entry.credential = turn.credential;
    }
    servers.push(entry);
  }
  return servers;
}

export function loadSavedTurnConfig(): TurnServerConfig {
  if (typeof window === 'undefined') {
    return { urls: '', username: '', credential: '' };
  }
  try {
    const raw = window.localStorage.getItem(TURN_STORAGE_KEY);
    if (!raw) {
      return { urls: '', username: '', credential: '' };
    }
    const parsed = JSON.parse(raw) as Partial<TurnServerConfig>;
    return {
      urls: typeof parsed.urls === 'string' ? parsed.urls : '',
      username: typeof parsed.username === 'string' ? parsed.username : '',
      credential: typeof parsed.credential === 'string' ? parsed.credential : '',
    };
  } catch {
    return { urls: '', username: '', credential: '' };
  }
}

export function saveTurnConfig(config: TurnServerConfig): void {
  if (typeof window === 'undefined') {
    return;
  }
  if (!config.urls.trim()) {
    window.localStorage.removeItem(TURN_STORAGE_KEY);
    return;
  }
  window.localStorage.setItem(TURN_STORAGE_KEY, JSON.stringify(config));
}

export function inspectSdpCandidates(sdp: string): IceCandidateSummary {
  let hostIp = 0;
  const hostIps: string[] = [];
  let mdns = 0;
  let srflx = 0;
  let relay = 0;

  for (const line of sdp.split(/\r?\n/)) {
    if (!line.startsWith('a=candidate:')) {
      continue;
    }
    const parts = line.trim().split(/\s+/);
    const addr = parts[4] ?? '';
    const typIndex = parts.indexOf('typ');
    const typ = typIndex >= 0 ? parts[typIndex + 1] : '';
    if (typ === 'host') {
      if (addr.endsWith('.local')) {
        mdns++;
      } else {
        hostIp++;
        if (!addr.startsWith('fe80:') && !hostIps.includes(addr)) {
          hostIps.push(addr);
        }
      }
    } else if (typ === 'srflx' || typ === 'prflx') {
      srflx++;
    } else if (typ === 'relay') {
      relay++;
    }
  }
  return {
    hostIp,
    hostIps,
    mdns,
    srflx,
    relay,
    total: hostIp + mdns + srflx + relay,
  };
}

export function compactSdpCandidates(sdp: string): string {
  const summary = inspectSdpCandidates(sdp);
  const hasRealLanIp = summary.hostIps.some(ip => isPrivateLanIpv4(ip));
  return sdp
    .split(/\r?\n/)
    .filter(line => {
      if (!line.startsWith('a=candidate:')) {
        return true;
      }
      const parts = line.trim().split(/\s+/);
      const addr = parts[4] ?? '';
      // 192.0.0.0/29 (464XLAT cellular interface) is unreachable over LAN.
      if (addr.startsWith('192.0.0.')) {
        return false;
      }
      if (hasRealLanIp && sdp.length >= 1800 && addr.endsWith('.local')) {
        return false;
      }
      return true;
    })
    .join('\r\n');
}

function isPrivateLanIpv4(ip: string): boolean {
  return ip.startsWith('192.168.') || ip.startsWith('10.');
}

function sharesIpv4Subnet(a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean {
  for (const ipA of a) {
    const prefixA = ipA.split('.').slice(0, 3).join('.');
    if (ipA.split('.').length !== 4) {
      continue;
    }
    for (const ipB of b) {
      if (ipB.split('.').length === 4 && ipB.split('.').slice(0, 3).join('.') === prefixA) {
        return true;
      }
    }
  }
  return false;
}

export async function unlockLanIpPermission(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return false;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    stream.getTracks().forEach(t => t.stop());
    return true;
  } catch (err) {
    if (err instanceof DOMException && (err.name === 'NotFoundError' || err.name === 'OverconstrainedError')) {
      try {
        const audioStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        audioStream.getTracks().forEach(t => t.stop());
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }
}

export function diagnoseConnectionFailure(
  local: IceCandidateSummary | null,
  remote: IceCandidateSummary | null,
  hasTurn: boolean,
): string {
  const localOnlyMdns = local && local.mdns > 0 && local.hostIp === 0 && local.srflx === 0 && local.relay === 0;
  const remoteOnlyMdns = remote && remote.mdns > 0 && remote.hostIp === 0 && remote.srflx === 0 && remote.relay === 0;
  const missingHostIp = (local && local.hostIp === 0) || (remote && remote.hostIp === 0);

  if (localOnlyMdns || remoteOnlyMdns) {
    return 'Direct connection failed because the browser masked local IPs as .local mDNS addresses (often blocked by mobile/Windows firewalls or AP isolation) and no STUN/TURN path succeeded. Click "Unlock LAN IP", configure a TURN relay, switch to 6-Digit Room mode (falls back to the encrypted public relay), or use Optical Share (zero network).';
  }
  if (missingHostIp && !hasTurn) {
    return 'Direct connection failed. At least one device hid its LAN IP (LAN IP: 0), so same-Wi-Fi peers fall back to public STUN which most routers block (no Hairpin NAT). Click "Unlock LAN IP" on both devices, add a TURN relay, switch to 6-Digit Room mode (falls back to the encrypted public relay), or use Optical Share.';
  }
  if (local && remote && local.hostIps.length > 0 && remote.hostIps.length > 0) {
    if (!sharesIpv4Subnet(local.hostIps, remote.hostIps) && !hasTurn) {
      return `Subnet mismatch: local IP (${local.hostIps.join(', ')}) and peer IP (${remote.hostIps.join(', ')}) are on different subnets. An AdBlocker VPN on mobile or virtual adapter (WSL/Docker/VPN) on Windows may be intercepting traffic. Pause VPN/AdBlock DNS, switch to 6-Digit Room mode (falls back to the encrypted public relay), or use Optical Share.`;
    }
    if (!hasTurn) {
      return `Both devices are on the same subnet (${local.hostIps.join(', ')} ↔ ${remote.hostIps.join(', ')}), but direct UDP was blocked. On Windows, switch your Wi-Fi profile from Public to Private (or allow browser UDP in Defender Firewall), check router AP isolation, or switch to 6-Digit Room mode, which falls back to the encrypted public relay when direct P2P is blocked.`;
    }
  }
  if (!hasTurn) {
    return 'Direct P2P connection was blocked by a strict firewall, symmetric NAT, or router client isolation. Add a TURN relay in Network Settings, switch to 6-Digit Room mode (falls back to the encrypted public relay), or use Optical Share (works with zero network).';
  }
  return 'Peer connection failed even with TURN/STUN configured. Verify the TURN server URL/credentials and retry, or use Optical Share.';
}

export async function encodeSignalToken(payload: WebrtcSignalPayload): Promise<string> {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(payload));
  let bytes: Uint8Array = jsonBytes;
  let compressedFlag = '0';

  if (typeof CompressionStream !== 'undefined') {
    try {
      bytes = await runStream(jsonBytes, new CompressionStream('deflate-raw'));
      compressedFlag = '1';
    } catch {
      bytes = jsonBytes;
      compressedFlag = '0';
    }
  }
  return `${TOKEN_PREFIX}${compressedFlag}:${toBase64Url(bytes)}`;
}

export async function decodeSignalToken(raw: string): Promise<WebrtcSignalPayload> {
  const trimmed = raw.trim();
  if (!trimmed.startsWith(TOKEN_PREFIX)) {
    throw new Error('Invalid OmniShare WebRTC code. Expected a code starting with "osrtc1:".');
  }
  const rest = trimmed.slice(TOKEN_PREFIX.length);
  const sep = rest.indexOf(':');
  if (sep !== 1) {
    throw new Error('Malformed OmniShare WebRTC code.');
  }
  const flag = rest[0];
  const encoded = rest.slice(2);
  let bytes: Uint8Array = fromBase64Url(encoded);

  if (flag === '1') {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('This browser cannot decompress deflate-raw WebRTC codes.');
    }
    bytes = await runStream(bytes, new DecompressionStream('deflate-raw'));
  } else if (flag !== '0') {
    throw new Error('Unsupported WebRTC token encoding.');
  }

  const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Partial<WebrtcSignalPayload>;
  if (
    parsed.v !== 1 ||
    (parsed.kind !== 'offer' && parsed.kind !== 'answer') ||
    typeof parsed.sdp !== 'string' ||
    parsed.sdp.length < 10
  ) {
    throw new Error('Invalid WebRTC session payload.');
  }
  return { v: 1, kind: parsed.kind, sdp: parsed.sdp };
}

export async function sha256Hex(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

export async function waitForIceGathering(
  pc: RTCPeerConnection,
  hasExternalServers: boolean,
  timeoutMs = ICE_GATHER_TIMEOUT_MS,
): Promise<void> {
  if (pc.iceGatheringState === 'complete') {
    return;
  }
  await new Promise<void>(resolve => {
    let settled = false;
    let settleTimer: number | null = null;
    const finish = (): void => {
      if (!settled) {
        settled = true;
        pc.removeEventListener('icegatheringstatechange', onState);
        pc.removeEventListener('icecandidate', onCandidate);
        window.clearTimeout(maxTimer);
        if (settleTimer !== null) {
          window.clearTimeout(settleTimer);
        }
        resolve();
      }
    };
    const onState = (): void => {
      if (pc.iceGatheringState === 'complete') {
        finish();
      }
    };
    const onCandidate = (event: RTCPeerConnectionIceEvent): void => {
      if (!event.candidate) {
        finish();
        return;
      }
      // Once STUN/TURN or a candidate arrives, give remaining candidates a short 900ms window to finish.
      if (hasExternalServers && (event.candidate.type === 'srflx' || event.candidate.type === 'relay')) {
        if (settleTimer !== null) {
          window.clearTimeout(settleTimer);
        }
        settleTimer = window.setTimeout(finish, 900);
      }
    };
    const maxTimer = window.setTimeout(finish, timeoutMs);
    pc.addEventListener('icegatheringstatechange', onState);
    pc.addEventListener('icecandidate', onCandidate);
  });
}

export async function sendFileOverChannel(
  channel: RTCDataChannel,
  file: File,
  index: number,
  totalFiles: number,
  onBytesSent: (bytes: number) => void,
): Promise<void> {
  const hash = await sha256Hex(file);
  const meta: WebrtcFileMeta = {
    type: 'file-meta',
    index,
    totalFiles,
    name: file.name,
    size: file.size,
    mimeType: file.type || 'application/octet-stream',
    sha256: hash,
  };
  channel.send(JSON.stringify(meta));

  channel.bufferedAmountLowThreshold = BUFFER_HIGH_WATER / 2;
  let offset = 0;

  while (offset < file.size) {
    if (channel.readyState !== 'open') {
      throw new Error('Peer connection closed during transfer.');
    }
    if (channel.bufferedAmount > BUFFER_HIGH_WATER) {
      await waitForBufferDrain(channel);
    }
    const slice = file.slice(offset, Math.min(file.size, offset + CHUNK_SIZE));
    const chunk = await slice.arrayBuffer();
    channel.send(chunk);
    offset += chunk.byteLength;
    onBytesSent(offset);
  }

  const endMsg: WebrtcFileEnd = { type: 'file-end', index };
  channel.send(JSON.stringify(endMsg));
}

function waitForBufferDrain(channel: RTCDataChannel): Promise<void> {
  return new Promise((resolve, reject) => {
    const onLow = (): void => {
      cleanup();
      resolve();
    };
    const onClose = (): void => {
      cleanup();
      reject(new Error('Data channel closed while waiting for buffer drain.'));
    };
    const cleanup = (): void => {
      channel.removeEventListener('bufferedamountlow', onLow);
      channel.removeEventListener('close', onClose);
    };
    channel.addEventListener('bufferedamountlow', onLow);
    channel.addEventListener('close', onClose);
  });
}

async function runStream(
  input: Uint8Array,
  stream: CompressionStream | DecompressionStream,
): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  const copy = new Uint8Array(input.byteLength);
  copy.set(input);
  void writer.write(copy).then(() => writer.close());
  const chunks: Uint8Array[] = [];
  const reader = stream.readable.getReader();
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  const out = new Uint8Array(total);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.byteLength;
  }
  return out;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(encoded: string): Uint8Array {
  const padded = encoded.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((encoded.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export class WebrtcPeerManager {
  readonly status = signal<WebrtcStatus>('idle');
  readonly phase = signal('Ready to connect');
  readonly offerCode = signal('');
  readonly answerCode = signal('');
  readonly errorMessage = signal('');
  readonly progress = signal(0);
  readonly bytesTransferred = signal(0);
  readonly totalBytes = signal(0);
  readonly speedMbps = signal<number | null>(null);
  readonly currentFileName = signal('');
  readonly receivedFiles = signal<ReadonlyArray<ReceivedWebrtcFile>>([]);
  readonly localCandidates = signal<IceCandidateSummary | null>(null);
  readonly remoteCandidates = signal<IceCandidateSummary | null>(null);
  readonly connectingSeconds = signal(0);
  readonly iceStatsSummary = signal('');

  private pc: RTCPeerConnection | null = null;
  private channel: RTCDataChannel | null = null;
  private queuedFiles: File[] = [];
  private transferStartedAt = 0;
  private hasTurnConfigured = false;
  private connectTimerId: number | null = null;

  async createOffer(files: File[], iceServers: RTCIceServer[]): Promise<string> {
    if (files.length === 0) {
      throw new Error('Select at least one file or enter a note first.');
    }
    this.reset();
    this.queuedFiles = [...files];
    this.hasTurnConfigured = iceServers.some(s => String(s.urls).includes('turn'));
    const total = files.reduce((sum, f) => sum + f.size, 0);
    this.totalBytes.set(total);
    this.status.set('gathering');
    this.phase.set('Gathering network candidates…');

    const pc = new RTCPeerConnection({ iceServers });
    this.pc = pc;
    this.attachConnectionListeners(pc);

    const channel = pc.createDataChannel('omnishare-data', { ordered: true });
    channel.binaryType = 'arraybuffer';
    this.channel = channel;

    channel.onopen = () => {
      void this.streamQueuedFiles(channel);
    };
    channel.onerror = () => {
      this.fail('Peer data channel encountered an error.');
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await waitForIceGathering(pc, iceServers.length > 0);

    const localSdp = pc.localDescription?.sdp;
    if (!localSdp) {
      throw new Error('Unable to generate WebRTC offer.');
    }
    const compactSdp = compactSdpCandidates(localSdp);
    this.localCandidates.set(inspectSdpCandidates(compactSdp));
    const token = await encodeSignalToken({
      v: 1,
      kind: 'offer',
      sdp: compactSdp,
    });
    this.offerCode.set(token);
    this.status.set('waiting-answer');
    this.phase.set('Share the offer code, then paste the receiver’s answer.');
    return token;
  }

  async acceptAnswer(answerToken: string): Promise<void> {
    if (!this.pc) {
      throw new Error('Create an offer before accepting an answer.');
    }
    this.errorMessage.set('');
    const parsed = await decodeSignalToken(answerToken);
    if (parsed.kind !== 'answer') {
      throw new Error('Expected an Answer code from the receiving device.');
    }
    this.remoteCandidates.set(inspectSdpCandidates(parsed.sdp));
    this.status.set('connecting');
    this.phase.set('Connecting directly to peer…');
    this.startConnectTimer();
    await this.pc.setRemoteDescription({ type: 'answer', sdp: parsed.sdp });
  }

  async acceptOfferAndCreateAnswer(offerToken: string, iceServers: RTCIceServer[]): Promise<string> {
    this.reset();
    this.hasTurnConfigured = iceServers.some(s => String(s.urls).includes('turn'));
    const parsed = await decodeSignalToken(offerToken);
    if (parsed.kind !== 'offer') {
      throw new Error('Expected an Offer code from the sending device.');
    }
    this.remoteCandidates.set(inspectSdpCandidates(parsed.sdp));

    this.status.set('gathering');
    this.phase.set('Preparing connection response…');

    const pc = new RTCPeerConnection({ iceServers });
    this.pc = pc;
    this.attachConnectionListeners(pc);
    this.setupReceiverDataChannel(pc);

    await pc.setRemoteDescription({ type: 'offer', sdp: parsed.sdp });
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await waitForIceGathering(pc, iceServers.length > 0);

    const localSdp = pc.localDescription?.sdp;
    if (!localSdp) {
      throw new Error('Unable to generate WebRTC answer.');
    }
    const compactSdp = compactSdpCandidates(localSdp);
    this.localCandidates.set(inspectSdpCandidates(compactSdp));
    const token = await encodeSignalToken({
      v: 1,
      kind: 'answer',
      sdp: compactSdp,
    });
    this.answerCode.set(token);
    this.status.set('connecting');
    this.phase.set('Send this answer code back to the sender to start receiving.');
    this.startConnectTimer();
    return token;
  }

  reset(): void {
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
    this.queuedFiles = [];
    this.transferStartedAt = 0;
    this.hasTurnConfigured = false;
    this.stopConnectTimer();
    this.connectingSeconds.set(0);
    this.status.set('idle');
    this.phase.set('Ready to connect');
    this.offerCode.set('');
    this.answerCode.set('');
    this.errorMessage.set('');
    this.progress.set(0);
    this.bytesTransferred.set(0);
    this.totalBytes.set(0);
    this.speedMbps.set(null);
    this.currentFileName.set('');
    this.receivedFiles.set([]);
    this.localCandidates.set(null);
    this.remoteCandidates.set(null);
    this.iceStatsSummary.set('');
  }

  private attachConnectionListeners(pc: RTCPeerConnection): void {
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') {
        void this.captureIceStats(pc);
        this.fail(
          diagnoseConnectionFailure(this.localCandidates(), this.remoteCandidates(), this.hasTurnConfigured),
        );
      } else if (pc.connectionState === 'disconnected' && this.status() === 'transferring') {
        this.fail('Peer disconnected before the transfer finished.');
      }
    };
  }

  private async captureIceStats(pc: RTCPeerConnection): Promise<void> {
    try {
      const stats = await pc.getStats();
      let sent = 0;
      let recvResp = 0;
      let recvReq = 0;
      stats.forEach(report => {
        if (report.type === 'candidate-pair') {
          const pair = report as { requestsSent?: number; responsesReceived?: number; requestsReceived?: number };
          sent += pair.requestsSent ?? 0;
          recvResp += pair.responsesReceived ?? 0;
          recvReq += pair.requestsReceived ?? 0;
        }
      });
      this.iceStatsSummary.set(
        `ICE checks sent: ${sent}, responses: ${recvResp}, peer requests received: ${recvReq} (${this.connectingSeconds()}s)`,
      );
    } catch {
      // Ignore stats errors on closed connections.
    }
  }

  private async streamQueuedFiles(channel: RTCDataChannel): Promise<void> {
    this.stopConnectTimer();
    this.status.set('transferring');
    this.transferStartedAt = performance.now();
    const files = this.queuedFiles;
    const totalAll = files.reduce((sum, f) => sum + f.size, 0);
    let sentBeforeCurrent = 0;

    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        this.currentFileName.set(file.name);
        this.phase.set(`Streaming ${file.name} (${i + 1}/${files.length})…`);
        await sendFileOverChannel(channel, file, i, files.length, sentInFile => {
          const totalSent = sentBeforeCurrent + sentInFile;
          this.bytesTransferred.set(totalSent);
          this.progress.set(totalAll > 0 ? Math.min(100, (totalSent / totalAll) * 100) : 100);
          this.updateSpeed(totalSent);
        });
        sentBeforeCurrent += file.size;
      }
      this.progress.set(100);
      this.status.set('complete');
      this.phase.set(`Sent ${files.length} ${files.length === 1 ? 'item' : 'items'} successfully.`);
    } catch (error) {
      this.fail(error instanceof Error ? error.message : 'Transfer failed.');
    }
  }

  private setupReceiverDataChannel(pc: RTCPeerConnection): void {
    let activeMeta: WebrtcFileMeta | null = null;
    let activeChunks: Uint8Array[] = [];
    let receivedInFile = 0;
    const completed: ReceivedWebrtcFile[] = [];

    pc.ondatachannel = event => {
      const channel = event.channel;
      channel.binaryType = 'arraybuffer';
      this.channel = channel;

      channel.onopen = () => {
        this.stopConnectTimer();
        this.status.set('connected');
        this.phase.set('Connected — waiting for file stream…');
        this.transferStartedAt = performance.now();
      };

      channel.onmessage = async msg => {
        if (typeof msg.data === 'string') {
          const parsed = JSON.parse(msg.data) as WebrtcControlMessage;
          if (parsed.type === 'file-meta') {
            activeMeta = parsed;
            activeChunks = [];
            receivedInFile = 0;
            this.currentFileName.set(parsed.name);
            this.totalBytes.set(parsed.size);
            this.bytesTransferred.set(0);
            this.progress.set(0);
            this.status.set('transferring');
            this.phase.set(`Receiving ${parsed.name} (${parsed.index + 1}/${parsed.totalFiles})…`);
          } else if (parsed.type === 'file-end' && activeMeta) {
            const meta = activeMeta;
            this.status.set('verifying');
            this.phase.set(`Verifying SHA-256 for ${meta.name}…`);
            const blob = new Blob(activeChunks as BlobPart[], { type: meta.mimeType });
            const actualHash = await sha256Hex(blob);
            const verified = actualHash === meta.sha256;
            if (!verified) {
              this.fail(`Integrity check failed for ${meta.name}.`);
              return;
            }
            completed.push({
              name: meta.name,
              size: meta.size,
              mimeType: meta.mimeType,
              blob,
              verified,
            });
            this.receivedFiles.set([...completed]);
            activeMeta = null;
            activeChunks = [];
            if (meta.index + 1 >= meta.totalFiles) {
              this.progress.set(100);
              this.status.set('complete');
              this.phase.set(`Received & verified ${completed.length} ${completed.length === 1 ? 'item' : 'items'}.`);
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

      channel.onerror = () => {
        this.fail('Peer data channel closed unexpectedly.');
      };
    };
  }

  private updateSpeed(bytes: number): void {
    const seconds = (performance.now() - this.transferStartedAt) / 1000;
    if (seconds >= 0.35 && bytes > 0) {
      this.speedMbps.set(Math.round(((bytes * 8) / 1_000_000 / seconds) * 10) / 10);
    }
  }

  private startConnectTimer(): void {
    this.stopConnectTimer();
    this.connectingSeconds.set(0);
    if (typeof window === 'undefined') {
      return;
    }
    const started = Date.now();
    this.connectTimerId = window.setInterval(() => {
      this.connectingSeconds.set(Math.floor((Date.now() - started) / 1000));
    }, 1000);
  }

  private stopConnectTimer(): void {
    if (this.connectTimerId !== null && typeof window !== 'undefined') {
      window.clearInterval(this.connectTimerId);
    }
    this.connectTimerId = null;
  }

  private fail(message: string): void {
    this.stopConnectTimer();
    this.errorMessage.set(message);
    this.status.set('error');
    this.phase.set('Connection failed');
  }
}
