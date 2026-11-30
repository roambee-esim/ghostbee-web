import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TerminalLog } from '../src/components/appkit/terminal';
import {
  cmd,
  devicePath,
  failed,
  GHOSTBEE_PACKAGE,
  ghostbeeVersion,
  LIVE_MIN_VERSION_CODE,
  LIVE_STYLES,
  liveCapable,
  liveStylesFor,
  MAX_PICK,
  openLive,
  openSetWallpaper,
  pushWallpapers,
  stepStates,
  uriFromCall,
  uriFromQuery,
  validIds,
  WP_DIR,
  type WpBridge,
} from '../src/components/appkit/wallpaper';
import {
  blocker,
  canGo,
  exitNeedsConfirm,
  initialState,
  next,
  prev,
  STEPS,
} from '../src/components/appkit/wizard';

/** App Kit step 5 "Wallpapers": gating, the adb commands (mocked adb), honest logging. */
const t = (k: string, v: Record<string, string | number> = {}) =>
  `${k}${Object.keys(v).length ? ` ${JSON.stringify(v)}` : ''}`;
const size = (b: number) => `${Math.round(b / 1024)} KB`;

interface Call {
  kind: 'shell' | 'push';
  args: string[] | string;
  bytes?: number;
}
function fakeAdb(answers: (args: string[]) => string = () => '') {
  const calls: Call[] = [];
  const bridge: WpBridge = {
    async shell(args) {
      calls.push({ kind: 'shell', args });
      return answers(args);
    },
    async push(path, bytes) {
      calls.push({ kind: 'push', args: path, bytes: bytes.length });
    },
  };
  return { bridge, calls };
}
const okFetch = async (path: string) =>
  new Response(new Uint8Array(path.includes('rain') ? 2048 : 1024), { status: 200 });

describe('wizard: optional wallpaper step', () => {
  const done = initialState({
    started: true,
    path: 'has-os',
    step: 'install',
    install: 'done',
    method: 'usb',
    termsAccepted: true,
    usbSupported: true,
  });
  it('sits between install and finish and needs the install done', () => {
    expect(STEPS.slice(STEPS.indexOf('choose'))).toEqual([
      'choose',
      'review',
      'method',
      'install',
      'wallpaper',
      'finish',
    ]);
    expect(next(done)).toBe('wallpaper');
    expect(next({ ...done, step: 'wallpaper' })).toBe('finish');
    expect(prev({ ...done, step: 'wallpaper' })).toBe('install');
    expect(blocker({ ...done, install: 'idle' }, 'wallpaper')).toBe('not-installed');
    expect(canGo(done, 'wallpaper')).toBe(true);
  });
  it('is skippable: finish is reachable without touching it', () => {
    expect(canGo({ ...done, step: 'wallpaper' }, 'finish')).toBe(true);
    expect(canGo(done, 'finish')).toBe(true);
  });
  it('nothing moves while wallpapers are pushed; leaving asks first', () => {
    const busy = { ...done, step: 'wallpaper' as const, wallpaper: 'running' as const };
    for (const to of ['choose', 'install', 'finish'] as const)
      expect(blocker(busy, to)).toBe('running');
    expect(exitNeedsConfirm(busy)).toBe(true);
    expect(exitNeedsConfirm({ ...busy, wallpaper: 'idle' })).toBe(false);
  });
});

describe('adb commands', () => {
  it('pushes into Pictures/GhostBee and builds the documented intents', () => {
    expect(WP_DIR).toBe('/sdcard/Pictures/GhostBee');
    expect(devicePath('gb-rain-03')).toBe('/sdcard/Pictures/GhostBee/gb-rain-03.webp');
    expect(cmd.mkdir()).toEqual(['mkdir', '-p', '/sdcard/Pictures/GhostBee']);
    expect(cmd.scanBroadcast('gb-rain-03').join(' ')).toBe(
      'am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Pictures/GhostBee/gb-rain-03.webp',
    );
    expect(cmd.scanCall('gb-rain-03').join(' ')).toBe(
      'content call --uri content://media --method scan_file --arg /sdcard/Pictures/GhostBee/gb-rain-03.webp',
    );
    expect(cmd.query('gb-rain-03').join(' ')).toBe(
      `content query --uri content://media/external/images/media --projection _id --where "_display_name='gb-rain-03.webp'"`,
    );
    expect(cmd.attach('content://media/external/images/media/7').join(' ')).toBe(
      'am start -a android.intent.action.ATTACH_DATA -c android.intent.category.DEFAULT -t image/webp -d content://media/external/images/media/7 --grant-read-uri-permission',
    );
    expect(cmd.picker().join(' ')).toBe('am start -a android.intent.action.SET_WALLPAPER');
    expect(cmd.live('io.ghostbee.app/io.ghostbee.app.wallpaper.CodeRainWallpaper').join(' ')).toBe(
      'am start -a android.service.wallpaper.CHANGE_LIVE_WALLPAPER --ecn android.service.wallpaper.extra.LIVE_WALLPAPER_COMPONENT io.ghostbee.app/io.ghostbee.app.wallpaper.CodeRainWallpaper',
    );
  });
  it('uses the live wallpaper contract of apps/ghost-android', () => {
    const c = JSON.parse(
      readFileSync(new URL('../src/data/live-wallpapers.json', import.meta.url), 'utf8'),
    );
    expect(GHOSTBEE_PACKAGE).toBe('io.ghostbee.app');
    expect(LIVE_MIN_VERSION_CODE).toBe(c.versionCode);
    expect(LIVE_STYLES.map((s) => s.id)).toEqual([
      'rain',
      'radar',
      'eye',
      'online',
      'glitch',
      'crt',
      'terminal',
      'wire',
      'hive',
      'stars',
    ]);
    // 0.2.0 (versionCode 2) has the first four; the 0.3.0 styles need versionCode 3.
    expect(liveStylesFor(2).map((s) => s.id)).toEqual(['rain', 'radar', 'eye', 'online']);
    expect(liveStylesFor(3)).toHaveLength(10);
    expect(liveStylesFor(1)).toEqual([]);
    for (const s of LIVE_STYLES) expect(s.since).toBe(LIVE_STYLES.indexOf(s) < 4 ? 2 : 3);
    for (const s of LIVE_STYLES)
      expect(s.component).toMatch(
        /^io\.ghostbee\.app\/io\.ghostbee\.app\.wallpaper\.\w+Wallpaper$/,
      );
  });
  it('parses device output', () => {
    expect(
      uriFromCall(
        'Result: Bundle[{android.intent.extra.STREAM=content://media/external_primary/images/media/42}]',
      ),
    ).toBe('content://media/external_primary/images/media/42');
    expect(
      uriFromCall('Error while accessing provider:media java.lang.SecurityException: …'),
    ).toBeNull();
    expect(uriFromQuery('Row: 0 _id=1234\n')).toBe('content://media/external/images/media/1234');
    expect(uriFromQuery('No result found.\n')).toBeNull();
    expect(failed('Starting: Intent { act=android.intent.action.ATTACH_DATA }')).toBe(false);
    expect(failed('Error: Activity not started, unable to resolve Intent { act=… }')).toBe(true);
    expect(
      ghostbeeVersion('    versionCode=2 minSdk=33 targetSdk=36\n    versionName=0.2.0\n'),
    ).toEqual({ code: 2, name: '0.2.0' });
    expect(ghostbeeVersion('Unable to find package: io.ghostbee.app')).toBeNull();
    expect(validIds(['gb-rain-03', 'x; rm -rf /', '../etc', 'gb-hud-01'])).toEqual([
      'gb-rain-03',
      'gb-hud-01',
    ]);
    expect(
      validIds(Array.from({ length: 20 }, (_, i) => `gb-hex-${String(i).padStart(2, '0')}`)),
    ).toHaveLength(MAX_PICK);
  });
});

describe('push + open with a mocked adb', () => {
  it('pushes each file, logs "[ OK ] pushed …" with its size, scans, and opens Set wallpaper', async () => {
    const { bridge, calls } = fakeAdb((a) => {
      if (a[0] === 'content' && a[1] === 'call')
        return `Result: Bundle[{android.intent.extra.STREAM=content://media/external_primary/images/media/${a.at(-1)?.includes('rain') ? 11 : 12}}]`;
      if (a[0] === 'am' && a[1] === 'start')
        return 'Starting: Intent { act=android.intent.action.ATTACH_DATA }';
      return '';
    });
    const log = new TerminalLog();
    const res = await pushWallpapers(['gb-rain-03', 'gb-hud-01'], {
      bridge,
      fetch: okFetch,
      log,
      t,
      size,
    });
    expect(res.pushed).toEqual(['gb-rain-03', 'gb-hud-01']);
    expect(calls.filter((c) => c.kind === 'push')).toEqual([
      { kind: 'push', args: '/sdcard/Pictures/GhostBee/gb-rain-03.webp', bytes: 2048 },
      { kind: 'push', args: '/sdcard/Pictures/GhostBee/gb-hud-01.webp', bytes: 1024 },
    ]);
    expect(calls[0]).toEqual({ kind: 'shell', args: cmd.mkdir() });
    expect(log.text()).toContain('[  OK  ] term.pushed {"file":"gb-rain-03.webp","size":"2 KB"}');
    expect(res.uris['gb-rain-03']).toBe('content://media/external_primary/images/media/11');
    const how = await openSetWallpaper('gb-rain-03', res.uris['gb-rain-03']!, { bridge, log, t });
    expect(how).toBe('attach');
    expect(calls.at(-1)).toEqual({
      kind: 'shell',
      args: cmd.attach('content://media/external_primary/images/media/11'),
    });
    // waiting, never "set": the phone-side confirmation is the visitor's
    expect(log.lines.at(-1)).toMatchObject({ status: 'INFO', text: 'term.opened' });
    expect(log.text()).not.toMatch(/term\.confirmed|PASS/);
  });
  it('falls back to the broadcast + query, then to the wallpaper picker', async () => {
    let queries = 0;
    const { bridge, calls } = fakeAdb((a) => {
      if (a[1] === 'call') return 'Error while accessing provider:media';
      if (a[1] === 'query') return ++queries < 2 ? 'No result found.' : 'Row: 0 _id=99';
      if (a.includes('android.intent.action.ATTACH_DATA'))
        return 'Error: Activity not started, unable to resolve Intent';
      if (a.includes('android.intent.action.SET_WALLPAPER'))
        return 'Starting: Intent { act=android.intent.action.SET_WALLPAPER }';
      return '';
    });
    const log = new TerminalLog();
    const res = await pushWallpapers(['gb-mono-04'], {
      bridge,
      fetch: okFetch,
      log,
      t,
      size,
      sleep: async () => {},
    });
    expect(
      calls.some(
        (c) =>
          c.kind === 'shell' &&
          (c.args as string[]).includes('android.intent.action.MEDIA_SCANNER_SCAN_FILE'),
      ),
    ).toBe(true);
    expect(res.uris['gb-mono-04']).toBe('content://media/external/images/media/99');
    expect(await openSetWallpaper('gb-mono-04', res.uris['gb-mono-04']!, { bridge, log, t })).toBe(
      'picker',
    );
    expect(log.lines.at(-1)).toMatchObject({ status: 'INFO', text: 'term.picker' });
  });
  it('a file the photo library never reports is a WARN, not an OK; a failed fetch is a FAIL', async () => {
    const { bridge } = fakeAdb(() => '');
    const log = new TerminalLog();
    const res = await pushWallpapers(['gb-hex-02', 'gb-hex-03'], {
      bridge,
      fetch: async (p) => (p.includes('hex-03') ? new Response('', { status: 404 }) : okFetch(p)),
      log,
      t,
      size,
      sleep: async () => {},
    });
    expect(res.pushed).toEqual(['gb-hex-02']);
    expect(res.failed).toEqual(['gb-hex-03']);
    expect(log.lines.find((l) => l.text.startsWith('term.notIndexed'))?.status).toBe('WARN');
    expect(log.lines.find((l) => l.text.startsWith('term.pushFail'))?.status).toBe('FAIL');
    expect(log.lines.some((l) => l.status === 'OK' && l.text.startsWith('term.indexed'))).toBe(
      false,
    );
  });
  it('when nothing can open, it says so and logs no success', async () => {
    const { bridge } = fakeAdb((a) => (a[0] === 'am' ? 'Error: Activity not started' : ''));
    const log = new TerminalLog();
    expect(await openSetWallpaper('gb-rain-01', null, { bridge, log, t })).toBe('failed');
    expect(log.lines.at(-1)?.status).toBe('WARN');
    expect(log.lines.some((l) => l.status === 'OK')).toBe(false);
  });
  it('offers live wallpapers only for GhostBee versionCode ≥ 2 and opens the right component', async () => {
    const old = fakeAdb(() => 'versionCode=1 minSdk=33\n versionName=0.1.0');
    expect(await liveCapable({ bridge: old.bridge, log: new TerminalLog(), t })).toBeNull();
    const none = fakeAdb(() => 'Unable to find package');
    expect(await liveCapable({ bridge: none.bridge, log: new TerminalLog(), t })).toBeNull();
    const cur = fakeAdb((a) =>
      a[0] === 'dumpsys' ? 'versionCode=2 minSdk=33\n versionName=0.2.0' : 'Starting: Intent { }',
    );
    const log = new TerminalLog();
    expect(await liveCapable({ bridge: cur.bridge, log, t })).toEqual({ code: 2, name: '0.2.0' });
    expect(cur.calls[0]).toEqual({
      kind: 'shell',
      args: ['dumpsys', 'package', 'io.ghostbee.app'],
    });
    expect(await openLive(LIVE_STYLES[1]!, { bridge: cur.bridge, log, t })).toBe(true);
    expect(cur.calls.at(-1)?.args).toEqual(
      cmd.live('io.ghostbee.app/io.ghostbee.app.wallpaper.RadarWallpaper'),
    );
    expect(log.lines.at(-1)).toMatchObject({ status: 'INFO', text: 'term.liveOpened' });
  });
});

describe('instruction panel', () => {
  it('USB: highlights the current action; phone steps are done only after confirmation', () => {
    expect(stepStates('usb', 'idle')).toEqual(['now', 'todo', 'todo', 'todo', 'todo', 'todo']);
    expect(stepStates('usb', 'pushing')).toEqual(['done', 'now', 'todo', 'todo', 'todo', 'todo']);
    expect(stepStates('usb', 'opening')).toEqual(['done', 'done', 'now', 'todo', 'todo', 'todo']);
    expect(stepStates('usb', 'waiting')).toEqual(['done', 'done', 'now', 'now', 'now', 'now']);
    expect(stepStates('usb', 'confirmed').every((s) => s === 'done')).toBe(true);
  });
  it('live and QR paths', () => {
    expect(stepStates('live', 'idle')).toEqual(['todo', 'todo', 'todo']);
    expect(stepStates('live', 'waiting')).toEqual(['now', 'now', 'now']);
    expect(stepStates('live', 'confirmed')).toEqual(['done', 'done', 'done']);
    expect(stepStates('qr', 'idle')).toEqual(['now', 'todo', 'todo']);
  });
});
