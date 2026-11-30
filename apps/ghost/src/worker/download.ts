/**
 * /download/*: the GhostBee APK (ADR 0135). The files are static assets copied in at build time
 * (scripts/release.mjs): `ghostbee-<version>.apk` (never changes), `ghostbee.apk` (the latest) and
 * `latest.json` (what Obtainium and scripts read). Cache rules are in ./headers.ts.
 */

export const APK_TYPE = 'application/vnd.android.package-archive';
export const LATEST_JSON = '/download/latest.json';
export const LATEST_APK = '/download/ghostbee.apk';

/** `/download/ghostbee-0.1.0.apk` → `0.1.0`; null for any other path. */
const VERSIONED_RE = /^\/download\/ghostbee-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)\.apk$/;
export const apkVersionOf = (path: string): string | null => VERSIONED_RE.exec(path)?.[1] ?? null;

export const isApkPath = (path: string): boolean =>
  path === LATEST_APK || apkVersionOf(path) !== null;

/** The version in latest.json, or null (missing / unreadable). */
async function latestVersion(request: Request, assets: Fetcher): Promise<string | null> {
  try {
    const res = await assets.fetch(new Request(new URL(LATEST_JSON, request.url)));
    if (!res.ok) return null;
    const j = (await res.json()) as { version?: unknown };
    const v = typeof j.version === 'string' ? j.version : null;
    return v && apkVersionOf(`/download/ghostbee-${v}.apk`) ? v : null;
  } catch {
    return null;
  }
}

/**
 * An APK response from the assets: the Android package type and a download file name that carries
 * the version (`ghostbee-0.1.0.apk` also for the latest alias, read from latest.json).
 */
export async function apkResponse(
  request: Request,
  path: string,
  res: Response,
  assets: Fetcher,
): Promise<Response> {
  if (!res.ok && res.status !== 206 && res.status !== 304) return res;
  const version = apkVersionOf(path) ?? (await latestVersion(request, assets));
  const out = new Response(res.body, res);
  out.headers.set('content-type', APK_TYPE);
  out.headers.set(
    'content-disposition',
    `attachment; filename="${version ? `ghostbee-${version}.apk` : 'ghostbee.apk'}"`,
  );
  return out;
}
