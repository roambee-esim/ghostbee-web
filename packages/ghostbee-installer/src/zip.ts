/**
 * A deliberately small ZIP reader for ONE purpose: before anything is written to the phone, read
 * `<codename>-install-<version>/android-info.txt` from the (already signature-checked) factory
 * zip and make sure its `require board=` names the connected device. fastboot.js performs the
 * same check again during flashing (script.txt `check-requirements`); this is the earlier,
 * independent copy of that check, so a wrong image is refused before the first fastboot command.
 *
 * It also checks the layout the official installer relies on: a top-level directory named
 * exactly after the file, with `script.txt` (the "optimized" factory image format).
 */
import { InstallerError } from './errors';

const EOCD = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_EOCD = 0x06064b50;
const CDH = 0x02014b50;
const LFH = 0x04034b50;
const MAX_CD = 16 * 1024 * 1024;
const MAX_TEXT = 64 * 1024;

export interface ZipEntry {
  name: string;
  method: number;
  flags: number;
  compressedSize: number;
  size: number;
  offset: number;
}

const bad = (msg: string): never => {
  throw new InstallerError('zip.format', msg);
};

async function read(blob: Blob, start: number, end: number): Promise<DataView> {
  if (start < 0 || end > blob.size || start > end) bad('out of range');
  return new DataView(await blob.slice(start, end).arrayBuffer());
}

const u64 = (v: DataView, o: number): number => {
  const n = v.getBigUint64(o, true);
  if (n > BigInt(Number.MAX_SAFE_INTEGER)) bad('size too large');
  return Number(n);
};

export async function listEntries(blob: Blob): Promise<ZipEntry[]> {
  const tailLen = Math.min(blob.size, 22 + 0xffff + 20);
  const tailStart = blob.size - tailLen;
  const tail = await read(blob, tailStart, blob.size);
  let e = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === EOCD) {
      e = i;
      break;
    }
  }
  if (e < 0) bad('no end of central directory');
  let count = tail.getUint16(e + 10, true);
  let cdSize = tail.getUint32(e + 12, true);
  let cdOffset = tail.getUint32(e + 16, true);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    const l = e - 20;
    if (l < 0 || tail.getUint32(l, true) !== ZIP64_LOCATOR) bad('zip64 locator missing');
    const z = u64(tail, l + 8);
    const z64 = await read(blob, z, z + 56);
    if (z64.getUint32(0, true) !== ZIP64_EOCD) bad('zip64 end record missing');
    count = u64(z64, 32);
    cdSize = u64(z64, 40);
    cdOffset = u64(z64, 48);
  }
  if (cdSize > MAX_CD || cdOffset + cdSize > blob.size) bad('central directory too large');
  const cd = await read(blob, cdOffset, cdOffset + cdSize);
  const dec = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });
  const out: ZipEntry[] = [];
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > cd.byteLength || cd.getUint32(p, true) !== CDH) bad('bad central header');
    const flags = cd.getUint16(p + 8, true);
    const method = cd.getUint16(p + 10, true);
    let compressedSize = cd.getUint32(p + 20, true);
    let size = cd.getUint32(p + 24, true);
    const nameLen = cd.getUint16(p + 28, true);
    const extraLen = cd.getUint16(p + 30, true);
    const commentLen = cd.getUint16(p + 32, true);
    let offset = cd.getUint32(p + 42, true);
    if (p + 46 + nameLen + extraLen + commentLen > cd.byteLength) bad('bad central header');
    const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen));
    // zip64 extended information: only the fields that are 0xFFFFFFFF, in this order.
    let x = p + 46 + nameLen;
    const xEnd = x + extraLen;
    while (x + 4 <= xEnd) {
      const id = cd.getUint16(x, true);
      const len = cd.getUint16(x + 2, true);
      if (id === 0x0001) {
        let q = x + 4;
        if (size === 0xffffffff) {
          size = u64(cd, q);
          q += 8;
        }
        if (compressedSize === 0xffffffff) {
          compressedSize = u64(cd, q);
          q += 8;
        }
        if (offset === 0xffffffff) offset = u64(cd, q);
      }
      x += 4 + len;
    }
    out.push({ name, method, flags, compressedSize, size, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Reads one small text entry (stored or deflated). */
export async function readTextEntry(blob: Blob, entry: ZipEntry): Promise<string> {
  if (entry.size > MAX_TEXT || entry.compressedSize > MAX_TEXT) bad('entry too large');
  if (entry.flags & 0x1) bad('encrypted entry');
  const h = await read(blob, entry.offset, entry.offset + 30);
  if (h.getUint32(0, true) !== LFH) bad('bad local header');
  const start = entry.offset + 30 + h.getUint16(26, true) + h.getUint16(28, true);
  const raw = new Uint8Array(
    (await read(blob, start, start + entry.compressedSize)).buffer as ArrayBuffer,
  );
  let bytes: Uint8Array;
  if (entry.method === 0) bytes = raw;
  else if (entry.method === 8) bytes = await inflateRaw(raw);
  else bad(`unsupported compression ${entry.method}`);
  if (bytes!.length !== entry.size) bad('size mismatch');
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes!);
}

/** All `require board=` values (`a|b` alternatives flattened). */
export function requiredBoards(androidInfo: string): string[] {
  const out: string[] = [];
  for (const line of androidInfo.replace(/\r/g, '').split('\n')) {
    const m = /^require\s+board=(.+)$/.exec(line.trim());
    if (m?.[1]) out.push(...m[1].split('|').map((s) => s.trim()));
  }
  return out;
}

export interface ZipCheck {
  prefix: string;
  boards: string[];
}

/**
 * Layout + board check. `fileName` is `<codename>-install-<version>.zip`, `product` the value
 * `getvar product` returned. Throws unless the zip has `<stem>/android-info.txt` and
 * `<stem>/script.txt` and android-info.txt requires exactly this board.
 */
export async function checkFactoryZip(
  blob: Blob,
  fileName: string,
  product: string,
): Promise<ZipCheck> {
  const prefix = fileName.replace(/\.zip$/, '');
  const entries = await listEntries(blob);
  const info = entries.find((e) => e.name === `${prefix}/android-info.txt`);
  const script = entries.find((e) => e.name === `${prefix}/script.txt`);
  if (!info || !script) {
    throw new InstallerError('zip.layout', `unexpected layout (no ${prefix}/android-info.txt)`);
  }
  const boards = requiredBoards(await readTextEntry(blob, info));
  if (boards.length === 0) {
    throw new InstallerError('zip.boardMissing', 'android-info.txt has no require board=');
  }
  if (!boards.includes(product)) {
    throw new InstallerError('zip.boardMismatch', `image is for ${boards.join('|')}`, {
      board: boards.join('|'),
      product,
    });
  }
  return { prefix, boards };
}
