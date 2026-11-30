/**
 * Fixed, untranslated text drawn INSIDE the visualizer's device screens (aria-hidden; every scene
 * has a translated text description). Two kinds:
 * - what the real devices show in English whatever the phone language: the Pixel bootloader and
 *   the boot notice are English-only, and the official installer's buttons are English;
 * - terminal-style status lines on the laptop (LTR in every locale, like code).
 * Everything the user reads outside the screens comes from `ghost.visualizer.*` (i18n).
 * Facts checked on grapheneos.org/install/web on 2026-11-29.
 */

export const OFFICIAL_INSTALLER = 'https://grapheneos.org/install/web';
export const OFFICIAL_VERIFY = 'https://grapheneos.org/install/web#verifying-installation';
export const OFFICIAL_INSTALLER_SHORT = 'grapheneos.org/install/web';

/** Scenes whose step happens in the official installer: the installer link stays in view there. */
export const INSTALLER_SCENES = [4, 5, 6, 7] as const;
/** The scene with the code rain (download + flash). */
export const RAIN_SCENE = 6;

/** The official installer's own button labels (English on grapheneos.org), in page order. */
export const INSTALLER_BUTTONS = [
  'Unlock bootloader',
  'Download release',
  'Flash release',
  'Lock bootloader',
] as const;

/** Our own drawing of a bootloader screen: generic wording, not a copy of the real screen. */
export const BOOT = {
  start: 'START',
  mode: 'Fastboot Mode',
  state: 'DEVICE STATE',
  locked: 'locked',
  unlocked: 'unlocked',
  unlockQ: 'UNLOCK THE BOOTLOADER?',
  lockQ: 'LOCK THE BOOTLOADER?',
  no: 'DO NOT CHANGE',
  yes: 'CONFIRM',
  notice: 'LOADING A DIFFERENT OS',
  id: 'ID',
} as const;

/** Laptop terminal lines per scene ([label, value, ok?]). */
export const TERM: Record<number, readonly (readonly [string, string, boolean?])[]> = {
  0: [
    ['mem_free', '>= 2 GB', true],
    ['disk_free', '>= 32 GB', true],
    ['browser', 'chromium', true],
    ['usb', 'direct', true],
    ['hub / vm', 'none', true],
  ],
  1: [['waiting', 'phone setup']],
  2: [['waiting', 'bootloader']],
  3: [
    ['usb', 'new device 18d1:4ee0'],
    ['mode', 'fastboot'],
    ['handshake', 'OK', true],
  ],
  8: [
    ['verified boot', 'ON', true],
    ['boot key hash', 'compare', true],
    ['oem unlocking', 'OFF', true],
    ['auditor', 'optional'],
  ],
  9: [
    ['install', 'complete', true],
    ['next', 'esim / ghostbee / apps'],
  ],
};

/** Deterministic hex "rain" for the static frame (no JS / reduced motion). */
export function staticRain(rows = 14, cols = 26): string {
  let seed = 0x9e3779b1;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const hex = '0123456789ABCDEF';
  const out: string[] = [];
  for (let r = 0; r < rows; r++) {
    let line = '';
    for (let c = 0; c < cols; c++) {
      const pair =
        rnd() < 0.18 ? '  ' : `${hex[Math.floor(rnd() * 16)]}${hex[Math.floor(rnd() * 16)]}`;
      line += `${pair} `;
    }
    out.push(line.trimEnd());
  }
  return out.join('\n');
}
