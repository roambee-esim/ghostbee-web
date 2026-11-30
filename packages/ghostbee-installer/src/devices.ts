/**
 * Supported devices: EXACTLY the official web installer's allowlist (web-install.js, commit
 * 62ea6b7f, line 243), same codenames, same order. test/devices.test.ts compares it with the
 * vendored upstream file; the build-time kill switch turns the installer off if upstream changes.
 * Model names: grapheneos.org/faq#supported-devices (checked 2026-11-29).
 */
export const SUPPORTED_DEVICES = [
  'stallion',
  'rango',
  'mustang',
  'blazer',
  'frankel',
  'tegu',
  'comet',
  'komodo',
  'caiman',
  'tokay',
  'akita',
  'husky',
  'shiba',
  'felix',
  'tangorpro',
  'lynx',
  'cheetah',
  'panther',
  'bluejay',
  'raven',
  'oriole',
] as const;

export type Codename = (typeof SUPPORTED_DEVICES)[number];

export const DEVICE_NAMES: Record<Codename, string> = {
  stallion: 'Pixel 10a',
  rango: 'Pixel 10 Pro Fold',
  mustang: 'Pixel 10 Pro XL',
  blazer: 'Pixel 10 Pro',
  frankel: 'Pixel 10',
  tegu: 'Pixel 9a',
  comet: 'Pixel 9 Pro Fold',
  komodo: 'Pixel 9 Pro XL',
  caiman: 'Pixel 9 Pro',
  tokay: 'Pixel 9',
  akita: 'Pixel 8a',
  husky: 'Pixel 8 Pro',
  shiba: 'Pixel 8',
  felix: 'Pixel Fold',
  tangorpro: 'Pixel Tablet',
  lynx: 'Pixel 7a',
  cheetah: 'Pixel 7 Pro',
  panther: 'Pixel 7',
  bluejay: 'Pixel 6a',
  raven: 'Pixel 6 Pro',
  oriole: 'Pixel 6',
};

/** Exact, case-sensitive match only (no trimming beyond what fastboot.js already does). */
export const isSupported = (product: string | null | undefined): product is Codename =>
  typeof product === 'string' && (SUPPORTED_DEVICES as readonly string[]).includes(product);
