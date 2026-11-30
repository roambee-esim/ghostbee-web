/**
 * Per-path headers for the GhostBee setup wizard pages (`/install`, `/apps` and their
 * `/<locale>/` copies): the same wizard, which runs the GhostBee Pixel installer
 * (packages/ghostbee-installer) and the App Kit. They are the ONLY pages that may connect to
 * another origin, and only to https://releases.grapheneos.org (release metadata, factory image, signature; the browser
 * downloads them directly, no proxy). It also needs WebUSB and the Screen Wake Lock for this
 * origin. Everything else stays as strict as the rest of the site: no inline script, no
 * third-party script, style, font or frame. `/install/visual` (the visualizer) is NOT matched.
 * Tested in test/installer-headers.test.ts.
 */
import { CSP, PERMISSIONS_POLICY } from './headers';

export const RELEASES_ORIGIN = 'https://releases.grapheneos.org';

export const isInstallerPage = (path: string): boolean =>
  /^\/(?:[a-z]{2}\/)?(?:install|apps)$/.test(path);

// Functions, not constants: headers.ts imports this module, so the base values are read at call
// time (a top-level constant here would hit the import cycle before CSP is initialised).
export const installerCsp = (): string =>
  `${CSP}; connect-src 'self' ${RELEASES_ORIGIN}; worker-src 'self'`;

export const installerPermissionsPolicy = (): string =>
  PERMISSIONS_POLICY.replace('usb=()', 'usb=(self)')
    .replace('screen-wake-lock=()', 'screen-wake-lock=(self)')
    .replace('fullscreen=()', 'fullscreen=(self)');

/** Overrides merged over the site-wide security headers for the installer page. */
export function installerHeaderOverrides(path: string): Record<string, string> {
  if (!isInstallerPage(path)) return {};
  return {
    'content-security-policy': installerCsp(),
    'permissions-policy': installerPermissionsPolicy(),
  };
}

/** The kill-switch file must never be served stale from a cache. */
export const INSTALLER_STATUS_PATH = '/installer-status.json';
