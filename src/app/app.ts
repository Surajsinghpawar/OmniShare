import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { filter } from 'rxjs';
import { APP_BUILD_DATE, APP_VERSION } from './app-version';

interface NavTab {
  readonly path: string;
  readonly icon: string;
  readonly label: string;
  readonly badge?: string;
}

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, MatIconModule, MatButtonModule],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App implements OnInit {
  readonly version = APP_VERSION;
  readonly buildDate = APP_BUILD_DATE;
  readonly isDark = signal(false);
  readonly sidebarOpen = signal(false);
  readonly sidebarCollapsed = signal(false);
  private readonly router = inject(Router);

  readonly primaryTabs: ReadonlyArray<NavTab> = [
    { path: 'optical', icon: 'light_mode', label: 'Optical Share', badge: 'Live' },
    { path: 'channels', icon: 'hub', label: 'All Channels' },
  ];

  readonly upcomingChannels = [
    { icon: 'swap_horiz', label: 'P2P WebRTC' },
    { icon: 'wifi_tethering', label: 'Wi-Fi Drop' },
    { icon: 'graphic_eq', label: 'Audio Link' },
  ];

  readonly currentPath = signal(this.pathFromUrl(this.router.url) || 'optical');
  readonly activeToolLabel = computed(
    () => this.primaryTabs.find(tab => tab.path === this.currentPath())?.label ?? 'Optical Share',
  );
  readonly versionSummary = computed(() => `OmniShare v${this.version} · Updated ${this.buildDate}`);

  constructor() {
    this.router.events
      .pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd))
      .subscribe(event => {
        this.currentPath.set(this.pathFromUrl(event.urlAfterRedirects) || 'optical');
      });
  }

  private pathFromUrl(url: string): string {
    return url.split(/[?#]/, 1)[0].replace(/^\/+|\/+$/g, '');
  }

  toggleTheme(): void {
    this.setTheme(!this.isDark(), true);
  }

  toggleSidebar(): void {
    this.sidebarOpen.update(open => !open);
  }

  closeSidebar(): void {
    this.sidebarOpen.set(false);
  }

  toggleSidebarCollapse(): void {
    const next = !this.sidebarCollapsed();
    this.sidebarCollapsed.set(next);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('omnishare-sidebar-collapsed', String(next));
    }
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
      this.setTheme(window.localStorage.getItem('omnishare-theme') === 'dark', false);
      if (window.localStorage.getItem('omnishare-sidebar-collapsed') === 'true') {
        this.sidebarCollapsed.set(true);
      }
    }
  }
}
