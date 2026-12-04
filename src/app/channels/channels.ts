import { Component } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink } from '@angular/router';

interface ShareChannelCard {
  readonly id: string;
  readonly name: string;
  readonly icon: string;
  readonly status: 'live' | 'planned';
  readonly route?: string;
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
        <p>Choose the right transfer transport for your devices. More offline and local network options coming soon.</p>
      </header>

      <div class="channels-grid">
        @for (channel of channels; track channel.id) {
          <article class="channel-card" [class.planned]="channel.status === 'planned'">
            <div class="channel-top">
              <span class="channel-icon"><mat-icon>{{ channel.icon }}</mat-icon></span>
              <span class="status-badge" [class.live]="channel.status === 'live'">
                {{ channel.status === 'live' ? 'Available' : 'Coming Soon' }}
              </span>
            </div>
            <h2>{{ channel.name }}</h2>
            <p>{{ channel.summary }}</p>
            <ul>
              @for (item of channel.highlights; track item) {
                <li>{{ item }}</li>
              }
            </ul>
            @if (channel.route) {
              <a class="launch-btn" [routerLink]="channel.route">
                <mat-icon>arrow_forward</mat-icon> Open {{ channel.name }}
              </a>
            } @else {
              <span class="planned-note">Planned in upcoming release</span>
            }
          </article>
        }
      </div>
    </div>
  `,
  styles: [`
    :host { display: block; color: var(--app-text); }
    .channels-page { width: min(1050px, 100%); box-sizing: border-box; margin: 0 auto; padding: clamp(24px, 5vw, 48px); }
    .page-header { margin-bottom: 24px; }
    .eyebrow { display: flex; align-items: center; gap: 7px; color: var(--app-purple); font-size: 11px; font-weight: 750; letter-spacing: 1px; }
    .eyebrow mat-icon { width: 17px; height: 17px; font-size: 17px; }
    h1 { margin: 12px 0 7px; font-size: clamp(28px, 4.5vw, 38px); letter-spacing: -1px; }
    .page-header p { margin: 0; color: var(--app-text-muted); font-size: 14px; }
    .channels-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; }
    @media (max-width: 760px) { .channels-grid { grid-template-columns: 1fr; } .channels-page { padding: 20px 14px; } }
    .channel-card { display: flex; flex-direction: column; padding: 20px; border: 1px solid var(--app-border); border-radius: 12px; background: var(--app-surface); box-shadow: 0 5px 18px rgba(20, 25, 45, 0.04); }
    .channel-card.planned { opacity: 0.85; }
    .channel-top { display: flex; align-items: center; justify-content: space-between; margin-bottom: 14px; }
    .channel-icon { display: grid; place-items: center; width: 40px; height: 40px; border-radius: 10px; background: var(--app-purple-light); color: var(--app-purple); }
    .status-badge { padding: 3px 9px; border-radius: 999px; font-size: 11px; font-weight: 650; background: var(--app-surface-2); color: var(--app-text-muted); }
    .status-badge.live { background: var(--app-success-bg); color: var(--app-success); }
    h2 { margin: 0 0 8px; font-size: 17px; }
    .channel-card p { margin: 0 0 12px; color: var(--app-text-muted); font-size: 13px; line-height: 1.5; }
    ul { margin: 0 0 16px; padding-left: 18px; color: var(--app-text-muted); font-size: 12px; line-height: 1.7; }
    .launch-btn { margin-top: auto; display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 9px 16px; border-radius: 7px; background: var(--app-btn-bg, var(--app-purple)); color: #fff; text-decoration: none; font-size: 13px; font-weight: 600; }
    .launch-btn:hover { background: var(--app-btn-hover, var(--app-purple-hover)); }
    .launch-btn mat-icon { width: 17px; height: 17px; font-size: 17px; }
    .planned-note { margin-top: auto; color: var(--app-text-muted); font-size: 12px; font-weight: 600; }
  `],
})
export class ShareChannels {
  readonly channels: ReadonlyArray<ShareChannelCard> = [
    {
      id: 'optical',
      name: 'Optical Share',
      icon: 'light_mode',
      status: 'live',
      route: '/optical',
      summary: 'Transfer encrypted files between screens and phone cameras with zero network, cables, or accounts.',
      highlights: [
        'Zstandard compression + AES-256-GCM encryption + SHA-256 verification',
        'Turbo B/W (128x96) & Standard B/W (104x78) with Reed-Solomon + GF(2) fountain recovery',
        'Fullscreen size presets (Small/Medium/Large) & Neutral Gray exposure background',
      ],
    },
    {
      id: 'webrtc',
      name: 'P2P Direct Share (WebRTC)',
      icon: 'swap_horiz',
      status: 'planned',
      summary: 'High-speed browser-to-browser data channel transfer using a short room code or QR handshake.',
      highlights: [
        'Direct encrypted peer-to-peer stream at full Wi-Fi speed',
        'Chunked resume & multi-file bundle support',
      ],
    },
    {
      id: 'local-drop',
      name: 'Local Wi-Fi Drop',
      icon: 'wifi_tethering',
      status: 'planned',
      summary: 'Instant local network file broadcast between devices connected to the same hotspot or router.',
      highlights: [
        'Zero external server storage',
        'Mobile-first QR pairing',
      ],
    },
    {
      id: 'audio',
      name: 'Acoustic / Text Drop',
      icon: 'graphic_eq',
      status: 'planned',
      summary: 'Lightweight ultrasonic key/snippet handoff for small credentials and quick room pairing.',
      highlights: [
        'Speaker-to-microphone pairing without Bluetooth',
        'Designed to bootstrap Wi-Fi/WebRTC channels',
      ],
    },
  ];
}
