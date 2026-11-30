/**
 * App Kit selection state: GhostBee pre-selected, presets, "select all recommended", and the
 * share hash (`/apps#apps=ghostbee,molly`) that the QR code carries to the phone. Pure.
 */

export const GHOSTBEE_ID = 'io.ghostbee.app';
export const PRESET_IDS = ['starter', 'messengers', 'vpn', 'travel', 'everything'] as const;
export type PresetId = (typeof PRESET_IDS)[number];

export interface SelectableApp {
  id: string;
  slug: string;
  presets?: readonly string[];
  recommended?: boolean;
  recommendOrder?: number;
}

export class Selection {
  readonly #ids = new Set<string>();
  readonly #order: string[];
  constructor(
    private readonly apps: readonly SelectableApp[],
    initial: Iterable<string> = [GHOSTBEE_ID],
  ) {
    this.#order = apps.map((a) => a.id);
    for (const id of initial) if (this.#order.includes(id)) this.#ids.add(id);
  }
  has(id: string) {
    return this.#ids.has(id);
  }
  set(id: string, on: boolean) {
    if (!this.#order.includes(id)) return;
    if (on) this.#ids.add(id);
    else this.#ids.delete(id);
  }
  toggle(id: string) {
    this.set(id, !this.has(id));
  }
  /** Adds every app of a preset (GhostBee is in every preset). Returns the ids added. */
  addPreset(p: PresetId): string[] {
    const added: string[] = [];
    for (const a of this.apps)
      if ((a.presets ?? []).includes(p) || a.id === GHOSTBEE_ID)
        if (!this.has(a.id)) {
          this.#ids.add(a.id);
          added.push(a.id);
        }
    return added;
  }
  /** Adds every recommended app (GhostBee stays selected). Returns the ids added. */
  selectRecommended(): string[] {
    const added: string[] = [];
    for (const a of recommended(this.apps))
      if (!this.has(a.id)) {
        this.#ids.add(a.id);
        added.push(a.id);
      }
    return added;
  }
  /** Clears everything but GhostBee… unless `all`. */
  clear(all = false) {
    const keep = !all && this.has(GHOSTBEE_ID);
    this.#ids.clear();
    if (keep) this.#ids.add(GHOSTBEE_ID);
  }
  /** Selected ids in catalog order (GhostBee first). */
  get ids(): string[] {
    return this.#order.filter((id) => this.#ids.has(id));
  }
  get size() {
    return this.#ids.size;
  }
  get ghostbeeOff() {
    return !this.#ids.has(GHOSTBEE_ID);
  }
}

/** Recommended apps in their order, GhostBee always first. */
export function recommended<T extends SelectableApp>(apps: readonly T[]): T[] {
  return apps
    .filter((a) => a.recommended || a.id === GHOSTBEE_ID)
    .sort((x, y) => {
      if (x.id === GHOSTBEE_ID) return -1;
      if (y.id === GHOSTBEE_ID) return 1;
      return (x.recommendOrder ?? 999) - (y.recommendOrder ?? 999);
    });
}

/** `#apps=ghostbee,molly` for the selected ids. */
export function toHash(apps: readonly SelectableApp[], ids: readonly string[]): string {
  const slugs = ids.map((id) => apps.find((a) => a.id === id)?.slug).filter(Boolean);
  return `#apps=${slugs.join(',')}`;
}

/**
 * Compact selection code for the QR link (`/apps#k=<code>`): one bit per app over the catalog's
 * package ids sorted A→Z, base64url. 58 apps → 10 characters. No server state: the phone page
 * rebuilds the selection from its own (same) catalog.
 */
export function toCode(apps: readonly SelectableApp[], ids: readonly string[]): string {
  const order = apps.map((a) => a.id).sort();
  const bytes = new Uint8Array(Math.ceil(order.length / 8));
  order.forEach((id, i) => {
    if (ids.includes(id)) bytes[i >> 3] = (bytes[i >> 3] as number) | (1 << (i & 7));
  });
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  const b64 = btoa(String.fromCharCode(...bytes.subarray(0, end)));
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromCode(apps: readonly SelectableApp[], code: string): string[] {
  const order = apps.map((a) => a.id).sort();
  let bin = '';
  try {
    bin = atob(code.replace(/-/g, '+').replace(/_/g, '/'));
  } catch {
    return [];
  }
  return order.filter((_, i) => ((bin.charCodeAt(i >> 3) || 0) >> (i & 7)) & 1);
}

/** `#k=<code>` (the QR link) for the selected ids. */
export const toShortHash = (apps: readonly SelectableApp[], ids: readonly string[]) =>
  `#k=${toCode(apps, ids)}`;

/** Selected ids from `#k=<code>` or `#apps=slug,slug` (unknown ones ignored), or null. */
export function fromHash(apps: readonly SelectableApp[], hash: string): string[] | null {
  const k = /(?:^#|&)k=([A-Za-z0-9_-]*)/.exec(hash);
  if (k) {
    const ids = fromCode(apps, k[1] ?? '');
    return apps.map((a) => a.id).filter((id) => ids.includes(id));
  }
  const m = /(?:^#|&)apps=([a-z0-9,-]*)/.exec(hash);
  if (!m) return null;
  const slugs = (m[1] ?? '').split(',').filter(Boolean);
  return apps.filter((a) => slugs.includes(a.slug)).map((a) => a.id);
}
