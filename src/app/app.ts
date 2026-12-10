import { Component, computed, HostListener, OnInit, signal } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { APP_BUILD_DATE, APP_CHANGELOG, APP_VERSION } from './app-version';

interface NavTab {
  readonly path: string;
  readonly icon: string;
  readonly label: string;
  readonly live?: boolean;
}

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, MatIconModule],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App implements OnInit {
  readonly version = APP_VERSION;
  readonly buildDate = APP_BUILD_DATE;
  readonly changelog = APP_CHANGELOG;
  readonly isDark = signal(false);
  readonly changelogOpen = signal(false);

  readonly primaryTabs: ReadonlyArray<NavTab> = [
    { path: 'optical', icon: 'light_mode', label: 'Optical', live: true },
    { path: 'webrtc', icon: 'swap_horiz', label: 'WebRTC', live: true },
    { path: 'local-drop', icon: 'wifi_tethering', label: 'Wi-Fi Drop', live: true },
    { path: 'audio', icon: 'graphic_eq', label: 'Acoustic', live: true },
    { path: 'channels', icon: 'hub', label: 'Channels' },
  ];

  readonly versionSummary = computed(() => `OmniShare v${this.version} · Updated ${this.buildDate}`);

  openChangelog(): void {
    this.changelogOpen.set(true);
  }

  closeChangelog(): void {
    this.changelogOpen.set(false);
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.changelogOpen()) {
      this.closeChangelog();
    }
  }

  toggleTheme(): void {
    this.setTheme(!this.isDark(), true);
  }

  private setTheme(isDark: boolean, persist: boolean): void {
    this.isDark.set(isDark);
    if (typeof window !== 'undefined') {
      window.document.documentElement.classList.toggle('dark-theme', isDark);
      if (persist) {
        window.localStorage.setItem('omnishare-theme', isDark ? 'dark' : 'light');
      }
    }
  }

  ngOnInit(): void {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem('omnishare-theme');
      if (saved === 'dark' || saved === 'light') {
        this.setTheme(saved === 'dark', false);
      } else {
        const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
        this.setTheme(prefersDark, false);
      }
    }
  }
}
