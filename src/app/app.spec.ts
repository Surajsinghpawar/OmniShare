import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { App } from './app';
import { APP_CHANGELOG, APP_VERSION } from './app-version';

describe('App changelog', () => {
  it('opens and closes the changelog modal and includes the current version', () => {
    const app = new App();
    expect(app.changelogOpen()).toBe(false);
    expect(app.changelog.some(entry => entry.version === APP_VERSION)).toBe(true);

    app.openChangelog();
    expect(app.changelogOpen()).toBe(true);

    app.onEscapeKey();
    expect(app.changelogOpen()).toBe(false);

    app.openChangelog();
    app.closeChangelog();
    expect(app.changelogOpen()).toBe(false);
    expect(APP_CHANGELOG.map(entry => entry.version)).toEqual(['1.3.1', '1.3.0', '1.2.0', '1.1.0', '1.0.0']);
  });
});
