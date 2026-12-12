export const APP_VERSION = '1.4.2';
export const APP_BUILD_DATE = '2026-12-13';

export type ChangelogCategory = 'Added' | 'Fixed' | 'Improved' | 'Tests';

export interface ChangelogItem {
  readonly category: ChangelogCategory;
  readonly text: string;
}

export interface ChangelogEntry {
  readonly version: string;
  readonly date: string;
  readonly summary: string;
  readonly items: ReadonlyArray<ChangelogItem>;
}

export const APP_CHANGELOG: ReadonlyArray<ChangelogEntry> = [
  {
    version: '1.4.2',
    date: '2026-12-13',
    summary: 'Unified UI system: one shared stylesheet for all share channels',
    items: [
      {
        category: 'Improved',
        text: 'Unified UI System: extracted the animated mode switcher, page shell/hero, drop zone, file list, pairing panels, TURN panel, code inputs, and error diagnostics into a single shared stylesheet — all four share channels (Optical, P2P, Local Wi-Fi, Acoustic) now render identical controls and switchers instead of four divergent copies.',
      },
      {
        category: 'Improved',
        text: 'Consistent Interactions: every share channel now gets the same hover states, sliding-tab animation, drop-zone feedback, and focus rings; added visible keyboard focus rings for all interactive controls.',
      },
      {
        category: 'Improved',
        text: 'Density Card Polish: upgraded the shared density cards to the richer icon+description layout (hover states, active icon fill) previously only in Optical Share.',
      },
      {
        category: 'Improved',
        text: 'CSS Deduplication: removed ~700 lines of duplicated component CSS (legacy unused switchers, byte-identical HUD/density/panel blocks, dead rules), shrinking optical-share.scss below the 8 kB component-style budget.',
      },
    ],
  },
  {
    version: '1.4.1',
    date: '2026-12-13',
    summary: '6-digit code pairing now works out-of-the-box on GitHub Pages',
    items: [
      {
        category: 'Added',
        text: 'Built-in public signaling relay for the 6-digit room mode: static deployments (e.g. GitHub Pages) now default to the E2E-encrypted relay hosted on Render, deployed from the bundled render.yaml.',
      },
      {
        category: 'Improved',
        text: 'Free-tier cold starts: the app pre-warms the relay /health endpoint before the WebSocket handshake, shows a "waking from sleep" hint after a few seconds, and retries the handshake up to 2 times before surfacing a diagnostic.',
      },
      {
        category: 'Improved',
        text: 'Sharper relay connection diagnostics: unreachable hosts, sleeping Render services, non-relay servers, and dev-proxy misconfigurations each report a distinct, actionable message; a lost signaling connection now fails the session explicitly.',
      },
      {
        category: 'Fixed',
        text: 'A race on the signaling WebSocket could drop messages that arrived while handlers were being attached, occasionally stalling room creation or joining.',
      },
      {
        category: 'Improved',
        text: 'Direct-P2P failure diagnostics (Serverless Code & Local Wi-Fi Drop) now suggest 6-Digit Room mode as a workaround, since it falls back to the encrypted public relay when direct UDP is blocked by firewalls or AP isolation.',
      },
    ],
  },
  {
    version: '1.4.0',
    date: '2026-12-12',
    summary: 'Adaptive sender mode, link-quality feedback & camera focus controls',
    items: [
      {
        category: 'Added',
        text: 'Adaptive Sender Mode: an "Auto-adapt density & FPS" toggle that automatically adjusts grid density and frame rate based on live link quality reported by the receiver.',
      },
      {
        category: 'Added',
        text: 'Receiver link-quality feedback: per-transmission SNR estimate, packet loss, scan FPS, and lock rate streamed back to the sender.',
      },
      {
        category: 'Added',
        text: 'Audio alignment feedback tones so the camera can be aimed by ear during scanning.',
      },
      {
        category: 'Added',
        text: 'Camera focus controls: tap-to-refocus, focus lock (Lock AF), and single-shot autofocus with live focus hints.',
      },
      {
        category: 'Added',
        text: 'Fullscreen sender display controls for background (gray/black/light), pattern size (small/medium/large), and frame rate (12–30 fps).',
      },
      {
        category: 'Improved',
        text: 'Shared sliding-tab indicator now animates mode switching in Optical Share and P2P Direct Share.',
      },
    ],
  },
  {
    version: '1.3.1',
    date: '2026-12-10',
    summary: 'Large-transfer fountain decoding fix & interactive changelog',
    items: [
      {
        category: 'Fixed',
        text: 'Optical Share transfers with >256 missing packets (e.g. 7,641-packet files in Ultra/Color modes) no longer stall near completion; FountainDecoder now uses symbolic peeling + inactivation decoding.',
      },
      {
        category: 'Fixed',
        text: 'Capped ReceiverManager.recoveryPercent at 99% while actively receiving so near-complete transfers do not display 100% before decryption begins.',
      },
      {
        category: 'Added',
        text: 'Clicking the version pill in the header opens the in-app release changelog.',
      },
      {
        category: 'Tests',
        text: 'Added regression tests for 7,641-packet fountain recovery and receiver progress capping.',
      },
    ],
  },
  {
    version: '1.3.0',
    date: '2026-12-06',
    summary: 'Color RGB optical transfer modes & live scan telemetry',
    items: [
      {
        category: 'Added',
        text: 'Color RGB optical modes: Hyper RGB (2.43 KB/frame), Mega RGB (3.65 KB/frame), and Max RGB (4.61 KB/frame) with 3D color LUT classification and automatic B/W ↔ Color switching.',
      },
      {
        category: 'Added',
        text: 'CameraColorProcessor worker with dynamic ROI crop tracking and digital zoom.',
      },
      {
        category: 'Improved',
        text: 'Live scan FPS window calculation, effectivePackets progress estimation, and UI entrance/reticle animations.',
      },
    ],
  },
  {
    version: '1.2.0',
    date: '2026-12-06',
    summary: 'Ultra B/W optical density & wake lock',
    items: [
      {
        category: 'Added',
        text: 'Ultra B/W (160×120, 2.05 KB/frame) density with auto-detection and lens barrel-distortion compensation.',
      },
      {
        category: 'Added',
        text: 'Screen Wake Lock during active sending, camera scanning, and receiving.',
      },
      {
        category: 'Improved',
        text: 'Reed-Solomon error correction performance and expanded GF(2) tail solver limit to 256 variables.',
      },
    ],
  },
  {
    version: '1.1.0',
    date: '2026-12-05',
    summary: 'WebRTC Direct Share, Local Wi-Fi Drop & Acoustic Drop',
    items: [
      {
        category: 'Added',
        text: 'P2P Direct Share (WebRTC) with 6-digit room pairing, trickle-ICE signaling, and E2E-encrypted WebSocket relay fallback.',
      },
      {
        category: 'Added',
        text: 'Local Wi-Fi Drop (zero-STUN LAN WebRTC) and Acoustic / Text Drop (dual-band 4-FSK modem with RS ECC).',
      },
      {
        category: 'Added',
        text: 'Cross-channel quick-note/file handoff, dark theme toggle, and GitHub Pages relay guard.',
      },
    ],
  },
  {
    version: '1.0.0',
    date: '2026-12-04',
    summary: 'Initial release',
    items: [
      {
        category: 'Added',
        text: 'Optical Share (B/W Standard 832 B/frame & Turbo 1.28 KB/frame) with Zstandard compression, AES-256-GCM encryption, Reed-Solomon ECC, and LT + GF(2) fountain codes.',
      },
      {
        category: 'Added',
        text: 'Share Channels overview hub.',
      },
    ],
  },
];
