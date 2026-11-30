import { describe, expect, it } from 'vitest';
import { CSP, cacheControl, securityHeaders } from '../src/worker/headers';
import { installerCsp, isInstallerPage } from '../src/worker/installer-headers';

const csp = (path: string) => securityHeaders(true, path)['content-security-policy'] as string;
const pp = (path: string) => securityHeaders(true, path)['permissions-policy'] as string;

describe('per-path CSP for the GhostBee setup wizard (/install, /apps)', () => {
  it('matches /install, /apps and their /<locale>/ copies only', () => {
    for (const p of ['/install', '/de/install', '/ar/install', '/zh/install', '/apps', '/de/apps'])
      expect(isInstallerPage(p)).toBe(true);
    for (const p of [
      '/install/visual',
      '/de/install/visual',
      '/guide/install',
      '/install/',
      '/installer',
      '/apps/',
      '/apps/NOTICE.txt',
      '/',
      '/legal/installer-terms',
      '/xx/yy/install',
    ])
      expect(isInstallerPage(p)).toBe(false);
  });
  it('allows connect-src to releases.grapheneos.org on the installer page only', () => {
    expect(csp('/install')).toBe(installerCsp());
    expect(csp('/install')).toContain("connect-src 'self' https://releases.grapheneos.org");
    expect(csp('/de/install')).toContain('https://releases.grapheneos.org');
    // /apps is the same wizard, entered at the apps part
    expect(csp('/apps')).toBe(installerCsp());
    for (const p of [
      '/',
      '/install/visual',
      '/guide/install',
      '/wallpapers',
      '/legal/installer-privacy',
      '/installer-status.json',
    ])
      expect(csp(p)).toBe(CSP);
    expect(CSP).not.toContain('grapheneos');
  });
  it('keeps the rest of the policy strict (self-hosted scripts and styles only)', () => {
    const c = csp('/install');
    expect(c).toContain("default-src 'self'");
    expect(c).toContain("script-src 'self'");
    expect(c).toContain("style-src 'self'");
    expect(c).toContain("frame-ancestors 'none'");
    expect(c).not.toMatch(
      /unsafe-inline|unsafe-eval|wasm-unsafe-eval|\*|blob:|https:\/\/(?!releases\.grapheneos\.org)/,
    );
    // exactly one third-party origin in the whole policy
    expect(c.match(/https:\/\/[^\s;]+/g)).toEqual(['https://releases.grapheneos.org']);
  });
  it('enables usb and screen wake lock for this origin on the installer page only', () => {
    expect(pp('/install')).toContain('usb=(self)');
    expect(pp('/install')).toContain('screen-wake-lock=(self)');
    expect(pp('/install')).not.toContain('usb=()');
    expect(pp('/')).toContain('usb=()');
    expect(pp('/')).toContain('screen-wake-lock=()');
    expect(pp('/install/visual')).toContain('usb=()');
  });
  it('the kill-switch file is always revalidated', () => {
    expect(cacheControl('/installer-status.json', 'application/json', 200)).toBe('no-cache');
  });
});
