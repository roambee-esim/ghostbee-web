/**
 * Build-time kill switch for the GhostBee Pixel installer (packages/ghostbee-installer,
 * status.ts). Fetches the official web-install.js from GitHub `main`, the GrapheneOS
 * `allowed_signers` and the stable channel file of every supported device, and writes
 * `/installer-status.json`. Anything unexpected (upstream changed, key changed, network down)
 * turns the installer OFF and prints a build warning; the page then says "temporarily
 * unavailable, please use the official installer" until a maintainer reviews the change.
 *
 * Env: GHOST_INSTALLER_OFF=1 switches it off by hand; GHOST_INSTALLER_OFFLINE=1 skips the
 * network (status off). The file goes stale after 7 days (`STATUS_MAX_AGE_DAYS`), so the site
 * must be rebuilt and deployed at least weekly (daily recommended) for the installer to stay on.
 */
import { createHash } from 'node:crypto';
import {
  buildStatus,
  channelUrl,
  type InstallerStatus,
  RELEASES_ORIGIN,
  SUPPORTED_DEVICES,
  UPSTREAM,
} from '@ghostbee/ghostbee-installer';

const TIMEOUT = 15_000;

async function get(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT), redirect: 'error' });
    if (res.status !== 200) return null;
    return await res.text();
  } catch {
    return null;
  }
}

let cached: Promise<InstallerStatus> | null = null;

export function installerStatus(): Promise<InstallerStatus> {
  cached ??= (async () => {
    const offline = process.env.GHOST_INSTALLER_OFFLINE === '1';
    const forceOff = process.env.GHOST_INSTALLER_OFF === '1';
    const src = offline ? null : await get(UPSTREAM.webInstaller.rawMainUrl);
    const signers = offline ? null : await get(`${RELEASES_ORIGIN}/allowed_signers`);
    const channels: Record<string, string | null> = {};
    await Promise.all(
      SUPPORTED_DEVICES.map(async (c) => {
        channels[c] = offline ? null : await get(channelUrl(c));
      }),
    );
    const status = buildStatus({
      upstreamWebInstallSha256:
        src === null ? null : createHash('sha256').update(src).digest('hex'),
      allowedSigners: signers,
      channels,
      now: new Date(),
      forceOff,
    });
    if (!status.enabled) {
      console.warn(
        `\n[ghostbee-installer] WARNING: installer switched OFF (${status.reasons.join(', ')}). ` +
          'The page tells visitors to use the official installer. Review upstream changes in ' +
          `${UPSTREAM.webInstaller.repo} (pinned ${UPSTREAM.webInstaller.commit.slice(0, 8)}) ` +
          'and the signing key, then update packages/ghostbee-installer.\n',
      );
    }
    const missing = SUPPORTED_DEVICES.filter((c) => !status.minVersion[c]);
    if (status.enabled && missing.length) {
      console.warn(`[ghostbee-installer] no stable version for: ${missing.join(', ')} (refused)`);
    }
    return status;
  })();
  return cached;
}
