import { createHash, generateKeyPairSync, type KeyObject, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import type { FastbootDeviceLike, Net } from '../src/engine';

export const FIX = join(import.meta.dirname, 'fixtures');
export const fixture = (name: string) => readFileSync(join(FIX, name));
export const fixtureText = (name: string) => readFileSync(join(FIX, name), 'utf8');

const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
const sshStr = (b: Buffer | Uint8Array | string) => {
  const x = typeof b === 'string' ? Buffer.from(b) : Buffer.from(b);
  return Buffer.concat([u32(x.length), x]);
};

export interface TestKey {
  privateKey: KeyObject;
  blob: Uint8Array;
}

export function makeKey(): TestKey {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = publicKey.export({ format: 'jwk' }).x as string;
  const key = Buffer.from(raw, 'base64url');
  return { privateKey, blob: new Uint8Array(Buffer.concat([sshStr('ssh-ed25519'), sshStr(key)])) };
}

/** Builds an armored SSHSIG exactly like `ssh-keygen -Y sign` (Ed25519). */
export function makeSshsig(
  k: TestKey,
  message: Uint8Array,
  opts: { namespace?: string; hash?: 'sha512' | 'sha256'; version?: number } = {},
): string {
  const ns = opts.namespace ?? 'factory images';
  const hash = opts.hash ?? 'sha512';
  const digest = createHash(hash).update(message).digest();
  const signed = Buffer.concat([
    Buffer.from('SSHSIG'),
    sshStr(ns),
    sshStr(''),
    sshStr(hash),
    sshStr(digest),
  ]);
  const sig = sign(null, signed, k.privateKey);
  const blob = Buffer.concat([
    Buffer.from('SSHSIG'),
    u32(opts.version ?? 1),
    sshStr(k.blob),
    sshStr(ns),
    sshStr(''),
    sshStr(hash),
    sshStr(Buffer.concat([sshStr('ssh-ed25519'), sshStr(sig)])),
  ]);
  const b64 = blob.toString('base64').replace(/.{70}/g, '$&\n');
  return `-----BEGIN SSH SIGNATURE-----\n${b64}\n-----END SSH SIGNATURE-----\n`;
}

/** Minimal ZIP writer (deflate or store), enough for the reader tests. */
export function makeZip(
  entries: { name: string; data: string | Buffer; store?: boolean }[],
): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const data = typeof e.data === 'string' ? Buffer.from(e.data) : e.data;
    const comp = e.store ? data : deflateRawSync(data);
    const name = Buffer.from(e.name);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(e.store ? 0 : 8, 8);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(name.length, 26);
    const local = Buffer.concat([lh, name, comp]);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(e.store ? 0 : 8, 10);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    centrals.push(Buffer.concat([ch, name]));
    locals.push(local);
    offset += local.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

export const REAL_ANDROID_INFO = () => fixtureText('tangorpro-android-info.txt');
export const REAL_SCRIPT = () => fixtureText('tangorpro-script.txt');

/** A factory-like zip for `codename` / `version` with the real tangorpro files' shape. */
export function factoryZip(codename: string, version: string, board = codename): Buffer {
  const p = `${codename}-install-${version}`;
  return makeZip([
    { name: `${p}/avb_pkmd.bin`, data: Buffer.alloc(1032, 7) },
    { name: `${p}/android-info.txt`, data: REAL_ANDROID_INFO().replaceAll('tangorpro', board) },
    { name: `${p}/boot.img`, data: Buffer.alloc(4096, 1) },
    { name: `${p}/script.txt`, data: REAL_SCRIPT().replaceAll('tangorpro', codename) },
  ]);
}

export class FailError extends Error {
  status = 'FAIL';
}

export interface MockDevice extends FastbootDeviceLike {
  vars: Record<string, string | null>;
  commands: string[];
  flashed: { size: number; wipe: boolean }[];
  failFlash?: boolean;
  rejectUnlock?: boolean;
  ability?: string;
  connected: boolean;
}

export function mockDevice(vars: Record<string, string | null>): MockDevice {
  const d: MockDevice = {
    vars: { 'snapshot-update-status': 'none', ...vars },
    commands: [],
    flashed: [],
    connected: false,
    get isConnected() {
      return d.connected;
    },
    async connect() {
      d.connected = true;
    },
    async getVariable(name) {
      d.commands.push(`getvar:${name}`);
      return d.vars[name] ?? null;
    },
    async runCommand(cmd) {
      d.commands.push(cmd);
      if (cmd === 'flashing get_unlock_ability') {
        return { text: `get_unlock_ability: ${d.ability ?? '1'}\n` };
      }
      if (cmd === 'flashing unlock') {
        if (d.rejectUnlock) throw new FailError('rejected');
        d.vars.unlocked = 'yes';
      }
      if (cmd === 'flashing lock') d.vars.unlocked = 'no';
      return { text: '' };
    },
    async flashFactoryZip(blob, wipe, _onReconnect, onProgress) {
      d.commands.push('flashFactoryZip');
      onProgress('flash', 'boot.img', 0.5);
      onProgress('flash', 'boot.img', 1);
      onProgress('wipe', 'userdata', 1);
      if (d.failFlash) throw new Error('USB transfer failed');
      d.flashed.push({ size: blob.size, wipe });
    },
  };
  return d;
}

export function mockNet(
  files: Record<string, string | Buffer>,
  redirect?: Record<string, string>,
): Net & {
  requests: string[];
} {
  const requests: string[] = [];
  const get = (url: string) => {
    requests.push(url);
    const f = files[url];
    if (f === undefined) throw new Error(`404 ${url}`);
    return f;
  };
  return {
    requests,
    async text(url) {
      const f = get(url);
      return { body: f.toString(), url: redirect?.[url] ?? url };
    },
    async blob(url, onProgress) {
      const f = get(url);
      onProgress(1);
      return {
        blob: new Blob([typeof f === 'string' ? f : new Uint8Array(f)]),
        url: redirect?.[url] ?? url,
      };
    },
  };
}
