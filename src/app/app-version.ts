export const APP_VERSION = '1.3.1';
export const APP_BUILD_DATE = '2026-12-10';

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
