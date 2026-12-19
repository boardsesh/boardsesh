import 'server-only';
import { createHash } from 'node:crypto';
import { ServerResponse } from 'node:http';
import { withClimbCacheInvalidation } from './climb-cache-state';
import { getClimbCacheTag, isClimbPurgeConfigured } from './climb-cache-tag';

const PROBE_TAG = 'boardsesh-climb-purge-probe';
const PROBE_SUCCESS_MS = 60 * 60_000;
const PROBE_FAILURE_MS = 60_000;

type Credentials = { zoneId: string; token: string };

function credentials(): Credentials | null {
  const { CLOUDFLARE_CLIMB_ZONE_ID: zoneId, CLOUDFLARE_CLIMB_PURGE_TOKEN: token } = process.env;
  return zoneId && token && isClimbPurgeConfigured() ? { zoneId, token } : null;
}

// https://developers.cloudflare.com/api/cache/methods/purge/
// Share one deadline across the request, response body and a single transient
// retry. The backend caller gives the whole revalidation route five seconds.
async function purgeTag({ zoneId, token }: Credentials, tag: string): Promise<boolean> {
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), 2_800);
  try {
    for (let attempt = 0; attempt < 2 && !controller.signal.aborted; attempt++) {
      try {
        const response = await fetch(`https://api.cloudflare.com/client/v4/zones/${zoneId}/purge_cache`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ tags: [tag] }),
          cache: 'no-store',
          redirect: 'error',
          signal: controller.signal,
        });
        if (response.status === 200) {
          const result: { success?: unknown } | null = await response.json();
          return result?.success === true;
        }
        await response.body?.cancel();
        if (response.status < 500 || response.headers.has('retry-after')) {
          return false;
        }
      } catch {
        // Do not log request options, transport errors or upstream response bodies.
      }
    }
    return false;
  } finally {
    clearTimeout(deadline);
  }
}

type Probe = { credentialKey: string; result: Promise<boolean> | boolean; expiresAt: number };
// Each Next bundle must observe the same in-flight probe and denial.
const probeKey = Symbol.for('boardsesh.climb-cache-probe');
const shared = ServerResponse as typeof ServerResponse & { [probeKey]?: Probe };

// Invalidate on rotation without storing a plaintext token on the shared constructor.
function credentialKey({ zoneId, token }: Credentials): string {
  return createHash('sha256').update(zoneId).update(token).digest('hex');
}

/** Probe a reserved, unused tag once per process, including concurrent cold renders. */
export function canPurgeClimbCache(): Promise<boolean> {
  const config = credentials();
  if (!config) {
    return Promise.resolve(false);
  }
  const probe = shared[probeKey];
  const key = credentialKey(config);
  if (probe && probe.credentialKey === key && Date.now() < probe.expiresAt) {
    return Promise.resolve(probe.result);
  }
  const current: Probe = {
    credentialKey: key,
    expiresAt: Infinity,
    result: purgeTag(config, PROBE_TAG).then((success) => {
      // Never retain a settled Promise with the first render's async context.
      current.result = success;
      current.expiresAt = Date.now() + (success ? PROBE_SUCCESS_MS : PROBE_FAILURE_MS);
      return current === shared[probeKey] && success;
    }),
  };
  shared[probeKey] = current;
  return Promise.resolve(current.result);
}

/** Always try real invalidations, even while admission is suspended after an error. */
export async function purgeClimbCache(climbUuid: string): Promise<boolean> {
  const tag = getClimbCacheTag(climbUuid);
  if (!tag) {
    // Legacy non-UUID identifiers never receive an edge tag.
    return true;
  }
  const config = credentials();
  if (!config) {
    // A completely unconfigured deployment still uses Next's data cache.
    return process.env.CLOUDFLARE_CLIMB_ZONE_ID === undefined && process.env.CLOUDFLARE_CLIMB_PURGE_TOKEN === undefined;
  }
  return withClimbCacheInvalidation(async () => {
    const success = await purgeTag(config, tag);
    if (!success) {
      shared[probeKey] = {
        credentialKey: credentialKey(config),
        result: false,
        expiresAt: Date.now() + PROBE_FAILURE_MS,
      };
    }
    return success;
  });
}
