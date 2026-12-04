import { Component } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink } from '@angular/router';

interface ShareChannelCard {
  readonly id: string;
  readonly name: string;
  readonly icon: string;
  readonly route: string;
  readonly bestFor: string;
  readonly summary: string;
  readonly highlights: ReadonlyArray<string>;
}

@Component({
  selector: 'app-share-channels',
  imports: [MatIconModule, RouterLink],
  template: `
    <div class="channels-page">
      <header class="page-header">
        <div class="eyebrow"><mat-icon>hub</mat-icon> MULTI-CHANNEL TRANSFER PLATFORM</div>
        <h1>Share Channels</h1>
        <p>All four device-to-device channels run directly in your browser with zero cloud storage. Pick the right transport for your environment.</p>
      </header>

      <div class="channels-grid">
        @for (channel of channels; track channel.id) {
          <article class="channel-card" [class.featured]="channel.id === 'optical'">
            <div class="channel-top">
              <div class="channel-identity">
                <span class="channel-icon"><mat-icon>{{ channel.icon }}</mat-icon></span>
                <span class="best-for">{{ channel.bestFor }}</span>
              </div>
              <span class="status-badge live">Live</span>
            </div>

            <h2>{{ channel.name }}</h2>
            <p>{{ channel.summary }}</p>

            <ul>
              @for (item of channel.highlights; track item) {
                <li>{{ item }}</li>
              }
            </ul>

            <div class="channel-actions">
              @if (channel.id === 'optical') {
                <a class="launch-btn" [routerLink]="channel.route" [queryParams]="{ mode: 'send' }">
                  <mat-icon>north_east</mat-icon> Send a file
                </a>
                <a class="launch-btn secondary" [routerLink]="channel.route" [queryParams]="{ mode: 'receive' }">
                  <mat-icon>south_west</mat-icon> Scan with camera
                </a>
              } @else {
                <a class="launch-btn" [routerLink]="channel.route">
                  <mat-icon>arrow_forward</mat-icon> Open {{ channel.name }}
                </a>
              }
            </div>
          </article>
        }
      </div>
    </div>
  `,
  styles: [`
    :host { display: block; color: var(--app-text); }
    .channels-page { width: min(1060px, 100%); margin: 0 auto; padding: clamp(22px, 4vw, 44px) clamp(14px, 3vw, 24px); }
    .page-header { margin-bottom: 24px; }
    .eyebrow { display: inline-flex; align-items: center; gap: 6px; color: var(--app-accent); font-size: 11px; font-weight: 700; letter-spacing: 0.9px; }
    .eyebrow mat-icon { width: 16px; height: 16px; font-size: 16px; }
    h1 { margin: 8px 0 6px; font-size: clamp(26px, 4vw, 34px); letter-spacing: -0.9px; }
    .page-header p { margin: 0; color: var(--app-text-muted); font-size: 14px; max-width: 64ch; line-height: 1.5; }
    .channels-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; }
    @media (max-width: 760px) { .channels-grid { grid-template-columns: 1fr; } }
    .channel-card { display: flex; flex-direction: column; padding: 22px; border: 1px solid var(--app-border); border-radius: 16px; background: var(--app-surface); box-shadow: var(--app-shadow-md); }
    .channel-card.featured { grid-column: 1 / -1; border-color: var(--app-accent-border); }
    .channel-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 14px; }
    .channel-identity { display: flex; align-items: center; gap: 10px; }
    .channel-icon { display: grid; place-items: center; width: 42px; height: 42px; border-radius: 11px; background: var(--app-accent-soft); color: var(--app-accent); }
    .best-for { font-size: 11.5px; font-weight: 600; color: var(--app-text-muted); }
    .status-badge.live { padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 650; background: var(--app-success-bg); color: var(--app-success); }
    h2 { margin: 0 0 8px; font-size: 18px; letter-spacing: -0.3px; }
    .channel-card p { margin: 0 0 12px; color: var(--app-text-muted); font-size: 13.5px; line-height: 1.55; }
    ul { margin: 0 0 18px; padding-left: 18px; color: var(--app-text-muted); font-size: 12.5px; line-height: 1.75; }
    .channel-actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: auto; }
    .launch-btn { display: inline-flex; align-items: center; justify-content: center; gap: 7px; padding: 10px 16px; border-radius: 10px; background: var(--app-btn-bg); color: #fff; text-decoration: none; font-size: 13px; font-weight: 600; transition: background 0.15s; }
    .launch-btn:hover { background: var(--app-btn-hover); }
    .launch-btn.secondary { background: var(--app-surface-2); color: var(--app-text); border: 1px solid var(--app-border); }
    .launch-btn.secondary:hover { background: var(--app-border); }
    .launch-btn mat-icon { width: 17px; height: 17px; font-size: 17px; }
  `],
})
export class ShareChannels {
  readonly channels: ReadonlyArray<ShareChannelCard> = [
    {
      id: 'optical',
      name: 'Optical Share',
      icon: 'light_mode',
      route: '/optical',
      bestFor: 'Air-gapped · Zero network',
      summary: 'Move files or quick notes between nearby screens and cameras using encrypted light frames — zero Wi-Fi, Bluetooth, cables, or accounts.',
      highlights: [
        'Zstandard compression + AES-256-GCM encryption + SHA-256 verification',
        'Turbo B/W (128×96) & Standard B/W (104×78) with Reed-Solomon + GF(2) fountain recovery',
        'Quick Note composer, code generator, and instant receiver text preview',
      ],
    },
    {
      id: 'webrtc',
      name: 'P2P Direct Share (WebRTC)',
      icon: 'swap_horiz',
      route: '/webrtc',
      bestFor: 'Large files · Across rooms or internet',
      summary: 'High-speed browser-to-browser DataChannel streaming using a compressed invite link or code handshake.',
      highlights: [
        'Direct DTLS-encrypted peer stream with chunked flow control',
        'Multi-file & Quick Note support with SHA-256 verification',
        'One-click Share Link (?offer=...) and optional STUN toggle',
      ],
    },
    {
      id: 'local-drop',
      name: 'Local Wi-Fi Drop',
      icon: 'wifi_tethering',
      route: '/local-drop',
      bestFor: 'Same router or mobile hotspot',
      summary: 'Zero-STUN LAN transfer between devices on the same Wi-Fi or hotspot, paired via a single optical frame or Room PIN.',
      highlights: [
        'Pure host-candidate LAN WebRTC with zero external servers',
        'Optical frame pairing (no typing long codes on mobile)',
        'Multi-file queue with SHA-256 verification',
      ],
    },
    {
      id: 'audio',
      name: 'Acoustic / Text Drop',
      icon: 'graphic_eq',
      route: '/audio',
      bestFor: 'Short secrets & passphrases · No camera needed',
      summary: 'Speaker-to-microphone Dual-Band 4-FSK modem for beaming passwords, room codes, or snippets across a desk.',
      highlights: [
        'Audible Chime (1.4–3.4 kHz) and Near-Ultrasonic (15.2–18.3 kHz) profiles',
        'CRC-32 + Reed-Solomon ECC with live microphone spectrum visualizer',
        'One-click Copy & .txt download',
      ],
    },
  ];
}
