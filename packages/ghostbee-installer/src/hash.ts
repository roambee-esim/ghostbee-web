/**
 * Streaming SHA-512 over a Blob (a factory image is ~1.8–2.2 GB, too big for one
 * `crypto.subtle.digest` call, which is not incremental). Uses the audited @noble/hashes 2.4.0,
 * vendored unmodified in vendor/noble-hashes (MIT). Reads 8 MiB slices and yields to the event
 * loop between them, so the page stays responsive and progress can be shown.
 */
import { sha512 } from '../vendor/noble-hashes/sha2.js';

export const HASH_CHUNK = 8 * 1024 * 1024;

export interface HashOptions {
  chunkSize?: number;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

const yieldToLoop = () => new Promise<void>((r) => setTimeout(r, 0));

export async function sha512Blob(blob: Blob, opts: HashOptions = {}): Promise<Uint8Array> {
  const chunk = opts.chunkSize ?? HASH_CHUNK;
  const h = sha512.create();
  const size = blob.size;
  opts.onProgress?.(0);
  for (let o = 0; o < size; o += chunk) {
    if (opts.signal?.aborted) throw opts.signal.reason ?? new Error('aborted');
    const part = new Uint8Array(await blob.slice(o, Math.min(size, o + chunk)).arrayBuffer());
    h.update(part);
    opts.onProgress?.(Math.min(1, (o + part.length) / size));
    await yieldToLoop();
  }
  opts.onProgress?.(1);
  return h.digest();
}

export const toHex = (b: Uint8Array): string =>
  Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
