/**
 * App Kit step 5 "Wallpapers" (optional): the pure part, unit-tested with a mocked adb
 * (test/appkit-wallpaper.test.ts). The UI is wallpaper-ui.ts; the wallpapers are the gallery's
 * (src/components/wallpapers/data.ts).
 *
 * USB path (the WebADB session of the install step is still open):
 *   mkdir -p /sdcard/Pictures/GhostBee
 *   for each picked file: fetch /wallpapers/phone/<id>.webp → adb sync push → OK "pushed …"
 *   media scan: `content call … scan_file` (returns the MediaStore URI on Android 11+), else the
 *     MEDIA_SCANNER_SCAN_FILE broadcast + `content query` by display name; OK only when a URI
 *     came back, WARN otherwise (the file is still in Pictures/GhostBee)
 *   open the system "Set wallpaper" screen for the main one: `am start -a ATTACH_DATA` with the
 *     content URI, else `am start -a SET_WALLPAPER` (the picker) → INFO "waiting for you"
 *   success is logged ONLY after the visitor confirms ("I set it"): Android asks the user to
 *     choose Home / Lock and tap Set wallpaper, adb cannot see that.
 * Live wallpaper (GhostBee app versionCode ≥ 2 on the phone): `am start -a CHANGE_LIVE_WALLPAPER`
 *   with the component from apps/ghost-android/live-wallpapers.json, same confirmation rule.
 */
// Copy of ghostbee-android's live-wallpapers.json (the export keeps them in sync).
import contract from '../../data/live-wallpapers.json';
import type { TerminalLog } from './terminal';

export const WP_DIR = '/sdcard/Pictures/GhostBee';
export const MAX_PICK = 12;
export const GHOSTBEE_PACKAGE = contract.package;
/** Live wallpapers ship with this versionCode (0.2.0). */
export const LIVE_MIN_VERSION_CODE = contract.versionCode;
export interface LiveStyle {
  id: string;
  label: string;
  component: string;
  /** First app versionCode with this style (the 0.3.0 styles need 3). */
  since: number;
}
export const LIVE_STYLES: readonly LiveStyle[] = contract.styles.map((s) => ({
  id: s.id,
  label: s.label,
  component: s.component,
  since: (s as { minVersionCode?: number }).minVersionCode ?? contract.versionCode,
}));
/** The styles the GhostBee app with this versionCode has. */
export const liveStylesFor = (code: number): readonly LiveStyle[] =>
  LIVE_STYLES.filter((s) => code >= s.since);
/** A still from the static set that shows each live style in the preview frame. */
export const LIVE_PREVIEW: Record<string, string> = {
  rain: 'gb-rain-01',
  radar: 'gb-radar-01',
  eye: 'gb-mono-04',
  online: 'gb-mono-10',
};

const ID = /^gb-[a-z]+-\d\d$/;
export const fileOf = (id: string) => `${id}.webp`;
export const devicePath = (id: string) => `${WP_DIR}/${fileOf(id)}`;

/** The shell commands, as argument lists (ya-webadb joins them with spaces for `sh -c`). */
export const cmd = {
  mkdir: () => ['mkdir', '-p', WP_DIR],
  scanCall: (id: string) => [
    'content',
    'call',
    '--uri',
    'content://media',
    '--method',
    'scan_file',
    '--arg',
    devicePath(id),
  ],
  scanBroadcast: (id: string) => [
    'am',
    'broadcast',
    '-a',
    'android.intent.action.MEDIA_SCANNER_SCAN_FILE',
    '-d',
    `file://${devicePath(id)}`,
  ],
  query: (id: string) => [
    'content',
    'query',
    '--uri',
    'content://media/external/images/media',
    '--projection',
    '_id',
    '--where',
    `"_display_name='${fileOf(id)}'"`,
  ],
  wake: () => ['input', 'keyevent', 'KEYCODE_WAKEUP'],
  attach: (uri: string) => [
    'am',
    'start',
    '-a',
    'android.intent.action.ATTACH_DATA',
    '-c',
    'android.intent.category.DEFAULT',
    '-t',
    'image/webp',
    '-d',
    uri,
    '--grant-read-uri-permission',
  ],
  picker: () => ['am', 'start', '-a', 'android.intent.action.SET_WALLPAPER'],
  live: (component: string) => [
    'am',
    'start',
    '-a',
    'android.service.wallpaper.CHANGE_LIVE_WALLPAPER',
    '--ecn',
    'android.service.wallpaper.extra.LIVE_WALLPAPER_COMPONENT',
    component,
  ],
  dumpsys: () => ['dumpsys', 'package', GHOSTBEE_PACKAGE],
};

/** The adb side this step needs (webadb.ts in the browser, a fake in tests). */
export interface WpBridge {
  shell(args: string[]): Promise<string>;
  push(path: string, bytes: Uint8Array): Promise<void>;
}

export interface WpDeps {
  bridge: WpBridge;
  fetch: (path: string) => Promise<Response>;
  log: TerminalLog;
  t: (key: string, vars?: Record<string, string | number>) => string;
  size: (bytes: number) => string;
  sleep?: (ms: number) => Promise<void>;
  onProgress?: (done: number, total: number, id: string) => void;
}

/** `am start` / `content` print errors on stdout; these mean "did not happen". */
export const failed = (out: string) =>
  /^(Error|Exception|java\.|Unknown|Bad|Usage:)|Error type|unable to resolve Intent|SecurityException|Permission Denial/im.test(
    out,
  );

/** MediaStore content URI from `content call` (Bundle with android.intent.extra.STREAM). */
export const uriFromCall = (out: string) =>
  failed(out) ? null : (/content:\/\/media\/[\w/-]*images\/media\/\d+/.exec(out)?.[0] ?? null);
/** URI from `content query` ("Row: 0 _id=123"). */
export const uriFromQuery = (out: string) => {
  const id = /\b_id=(\d+)/.exec(out)?.[1];
  return id ? `content://media/external/images/media/${id}` : null;
};
/** versionName / versionCode of the GhostBee app from `dumpsys package`, or null. */
export function ghostbeeVersion(out: string): { name: string; code: number } | null {
  const code = /versionCode=(\d+)/.exec(out)?.[1];
  if (!code) return null;
  return { code: Number(code), name: /versionName=(\S+)/.exec(out)?.[1] ?? '' };
}

export const validIds = (ids: readonly string[]) =>
  ids.filter((id) => ID.test(id)).slice(0, MAX_PICK);

export interface PushResult {
  pushed: string[];
  failed: string[];
  /** id → MediaStore content URI (only files the phone's photo library reported). */
  uris: Record<string, string>;
}

/** mkdir → for each: fetch + push (+ OK line) → media scan (+ OK / WARN). */
export async function pushWallpapers(ids: readonly string[], deps: WpDeps): Promise<PushResult> {
  const { bridge, log, t } = deps;
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const list = validIds(ids);
  const out: PushResult = { pushed: [], failed: [], uris: {} };
  log.run(t('term.mkdir', { dir: WP_DIR }), 'wallpapers');
  const mk = await bridge.shell(cmd.mkdir());
  if (failed(mk) || /denied|read-only/i.test(mk)) {
    log.fail(t('term.pushFail', { file: WP_DIR, reason: mk.trim().slice(0, 120) }), 'wallpapers');
    return { ...out, failed: [...list] };
  }
  let n = 0;
  for (const id of list) {
    const file = fileOf(id);
    deps.onProgress?.(n, list.length, id);
    try {
      const res = await deps.fetch(`/wallpapers/phone/${file}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      await bridge.push(devicePath(id), bytes);
      log.ok(t('term.pushed', { file, size: deps.size(bytes.length) }), 'wallpapers');
      out.pushed.push(id);
    } catch (e) {
      log.fail(
        t('term.pushFail', { file, reason: e instanceof Error ? e.message : String(e) }),
        'wallpapers',
      );
      out.failed.push(id);
    }
    n++;
    deps.onProgress?.(n, list.length, id);
  }
  for (const id of out.pushed) {
    const file = fileOf(id);
    log.run(t('term.scan', { file }), 'wallpapers');
    let uri = uriFromCall(await bridge.shell(cmd.scanCall(id)).catch(() => ''));
    if (!uri) {
      await bridge.shell(cmd.scanBroadcast(id)).catch(() => '');
      for (let i = 0; i < 4 && !uri; i++) {
        if (i) await sleep(500);
        uri = uriFromQuery(await bridge.shell(cmd.query(id)).catch(() => ''));
      }
    }
    if (uri) {
      out.uris[id] = uri;
      log.ok(t('term.indexed', { file }), 'wallpapers');
    } else log.warn(t('term.notIndexed', { file }), 'wallpapers');
  }
  return out;
}

export type OpenResult = 'attach' | 'picker' | 'failed';

/**
 * Opens the system "Set wallpaper" screen for `id` (ATTACH_DATA with its content URI) or, when
 * that cannot start, the wallpaper picker. Never logs success: the visitor confirms on the page.
 */
export async function openSetWallpaper(
  id: string,
  uri: string | null,
  deps: Pick<WpDeps, 'bridge' | 'log' | 't'>,
): Promise<OpenResult> {
  const { bridge, log, t } = deps;
  const file = fileOf(id);
  await bridge.shell(cmd.wake()).catch(() => '');
  log.run(t('term.open', { file }), 'wallpapers');
  if (uri) {
    const out = await bridge.shell(cmd.attach(uri)).catch((e) => `Error: ${e}`);
    if (!failed(out)) {
      log.info(t('term.opened'), 'wallpapers');
      return 'attach';
    }
  }
  const out = await bridge.shell(cmd.picker()).catch((e) => `Error: ${e}`);
  if (!failed(out)) {
    log.info(t('term.picker'), 'wallpapers');
    return 'picker';
  }
  log.warn(
    t('term.openFail', { reason: out.trim().split('\n')[0]?.slice(0, 120) ?? '' }),
    'wallpapers',
  );
  return 'failed';
}

/** The GhostBee app on the phone, when it can show live wallpapers (versionCode ≥ 2). */
export async function liveCapable(
  deps: Pick<WpDeps, 'bridge' | 'log' | 't'>,
): Promise<{ name: string; code: number } | null> {
  const v = ghostbeeVersion(await deps.bridge.shell(cmd.dumpsys()).catch(() => ''));
  if (v && v.code >= LIVE_MIN_VERSION_CODE) {
    deps.log.info(deps.t('term.ghostbee', { version: v.name, code: v.code }), 'wallpapers');
    return v;
  }
  deps.log.info(deps.t('term.noGhostbee'), 'wallpapers');
  return null;
}

export async function openLive(
  style: LiveStyle,
  deps: Pick<WpDeps, 'bridge' | 'log' | 't'>,
): Promise<boolean> {
  await deps.bridge.shell(cmd.wake()).catch(() => '');
  deps.log.run(deps.t('term.live', { style: style.label }), 'wallpapers');
  const out = await deps.bridge.shell(cmd.live(style.component)).catch((e) => `Error: ${e}`);
  if (failed(out)) {
    deps.log.warn(
      deps.t('term.openFail', { reason: out.trim().split('\n')[0]?.slice(0, 120) ?? '' }),
      'wallpapers',
    );
    return false;
  }
  deps.log.info(deps.t('term.liveOpened'), 'wallpapers');
  return true;
}

/* ---- instruction panel state (pure) ---------------------------------------------------------- */

export type WpPath = 'usb' | 'live' | 'qr';
/** idle → pushing → opening → waiting → confirmed (USB / live); QR stays idle. */
export type WpPhase = 'idle' | 'pushing' | 'opening' | 'waiting' | 'confirmed' | 'failed';
export type StepState = 'done' | 'now' | 'todo';

/**
 * State of each numbered instruction. USB (6): 1 keep unlocked, 2 copy (n of N), 3 screen opens,
 * 4 choose Home / Lock / both, 5 tap Set wallpaper, 6 come back and tap Done. Live (3): 1 preview
 * opens, 2 tap Set wallpaper, 3 choose. QR (3): the visitor's own pace, step 1 is highlighted.
 * Only the visitor's confirmation marks the phone-side steps done.
 */
export function stepStates(path: WpPath, phase: WpPhase): StepState[] {
  const fill = (n: number, now: number[], done: number[]) =>
    Array.from(
      { length: n },
      (_, i) => (done.includes(i) ? 'done' : now.includes(i) ? 'now' : 'todo') as StepState,
    );
  if (path === 'qr') return fill(3, [0], []);
  if (path === 'live') {
    if (phase === 'confirmed') return fill(3, [], [0, 1, 2]);
    if (phase === 'waiting' || phase === 'failed') return fill(3, [0, 1, 2], []);
    if (phase === 'opening') return fill(3, [0], []);
    return fill(3, [], []);
  }
  switch (phase) {
    case 'idle':
      return fill(6, [0], []);
    case 'pushing':
      return fill(6, [1], [0]);
    case 'opening':
      return fill(6, [2], [0, 1]);
    case 'waiting':
    case 'failed':
      return fill(6, [2, 3, 4, 5], [0, 1]);
    case 'confirmed':
      return fill(6, [], [0, 1, 2, 3, 4, 5]);
  }
}
