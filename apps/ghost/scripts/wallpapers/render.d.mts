import type { Spec } from './specs.mjs';
export function svgOf(spec: Spec, size?: 'phone' | 'tablet'): Promise<string>;
export function pixelsOf(
  spec: Spec,
  size?: 'phone' | 'tablet',
  scale?: number,
): Promise<{
  data: Buffer;
  info: { width: number; height: number; channels: number };
  svg: string;
  W: number;
  H: number;
}>;
export function webpUnder(
  data: Buffer,
  info: object,
  maxBytes: number,
): Promise<{ buf: Buffer; quality: number }>;
export function avifThumb(data: Buffer, info: object, w?: number): Promise<Buffer>;
