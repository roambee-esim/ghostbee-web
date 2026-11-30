/**
 * /wallpapers/zip/ghostbee-wallpapers-<family>.zip: one ZIP per wallpaper series, built into dist
 * at `astro build` from public/wallpapers (scripts/wallpapers/zip.mjs; reproducible bytes, the
 * size is in the manifest), so the WebP files are not stored twice in the repo. EN path only.
 * `astro build` runs in apps/ghost (package scripts and test/helpers/dist.ts), hence process.cwd().
 */
import { join } from 'node:path';
import type { APIRoute } from 'astro';
import { familyZip, zipName } from '../../../../../scripts/wallpapers/zip.mjs';
import { FAMILIES, WALLPAPERS } from '../../../../components/wallpapers/data';

export const getStaticPaths = () =>
  FAMILIES.map((family) => ({
    params: { lang: undefined, file: zipName(family) },
    props: { family },
  }));

export const GET: APIRoute = ({ props }) =>
  new Response(
    familyZip(
      (props as { family: string }).family,
      WALLPAPERS,
      join(process.cwd(), 'public/wallpapers'),
    ) as Uint8Array<ArrayBuffer>,
    {
      headers: { 'content-type': 'application/zip' },
    },
  );
