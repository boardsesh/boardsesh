import { FEATURE_FLAG_OVERRIDES_ENV, parseFeatureFlagOverrides } from '@boardsesh/analytics';
import { getBoardLaunchFlags, type BoardVisibilityFlags } from '@boardsesh/board-config/visibility';
import { logger } from '../../utils/logger';

/**
 * Board launch flags for a signed-out visitor, the way www decides them for its
 * gym directory (`getBoardDirectoryVisibility` in
 * packages/web/app/lib/boards/board-visibility.server.ts): one fixed PostHog
 * identity for every anonymous request, and `shareable` only when every flag
 * was actually decided. A timeout, an unknown flag or a PostHog error hides the
 * gated board for this answer and marks it not shareable, so it can never
 * become a cached public snapshot.
 */

/** The identity www evaluates for every signed-out visitor (`ANONYMOUS_DISTINCT_ID` in server-feature-flag.ts). */
export const ANONYMOUS_FLAG_DISTINCT_ID = 'anonymous-web-visitor';

const DEFAULT_POSTHOG_HOST = 'https://us.i.posthog.com';
const API_KEY_ENV_NAMES = ['POSTHOG_PROJECT_KEY', 'NEXT_PUBLIC_POSTHOG_KEY'] as const;
const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);
const FLAG_TIMEOUT_MS = 1_500;

export type AnonymousBoardVisibility = { flags: BoardVisibilityFlags; shareable: boolean };

type Environment = Record<string, string | undefined>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function flagsUrl(environment: Environment): URL | null {
  try {
    const host = environment.POSTHOG_HOST?.trim() || DEFAULT_POSTHOG_HOST;
    const url = new URL(`${host.replace(/\/+$/, '')}/flags/?v=2`);
    if (url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTNAMES.has(url.hostname))) {
      return url;
    }
  } catch {
    // An invalid host reads as "not decided".
  }
  return null;
}

/**
 * True or false when PostHog decided the flag, null when it did not (missing,
 * failed, quota-limited). A variant is "off": board launch gates take booleans
 * only, as on www and in the app.
 */
export function readLaunchFlagAnswer(payload: unknown, flagKey: string): boolean | null {
  if (!isRecord(payload) || payload.errorsWhileComputingFlags === true) {
    return null;
  }
  const detail = isRecord(payload.flags) ? payload.flags[flagKey] : undefined;
  if (isRecord(detail)) {
    if (detail.failed === true) {
      return null;
    }
    if (typeof detail.variant === 'string') {
      return false;
    }
    if (typeof detail.enabled === 'boolean') {
      return detail.enabled;
    }
  }
  const legacy = isRecord(payload.featureFlags) ? payload.featureFlags[flagKey] : undefined;
  if (typeof legacy === 'boolean') {
    return legacy;
  }
  return typeof legacy === 'string' ? false : null;
}

async function askPosthog(apiKey: string, url: URL, flagKeys: readonly string[]): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FLAG_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: apiKey,
        distinct_id: ANONYMOUS_FLAG_DISTINCT_ID,
        flag_keys_to_evaluate: flagKeys,
        geoip_disable: true,
      }),
      // A redirect could carry the project token somewhere else.
      redirect: 'error',
      signal: controller.signal,
    });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Every board launch flag for the anonymous identity. Never throws. */
export async function resolveAnonymousBoardVisibility(
  environment: Environment = process.env,
  launchFlags: readonly string[] = getBoardLaunchFlags(),
): Promise<AnonymousBoardVisibility> {
  const overrides = parseFeatureFlagOverrides(environment[FEATURE_FLAG_OVERRIDES_ENV]);
  const flags: Record<string, boolean> = {};
  const undecided = launchFlags.filter((flagKey) => {
    if (overrides[flagKey] === undefined) {
      return true;
    }
    flags[flagKey] = overrides[flagKey];
    return false;
  });
  if (undecided.length === 0) {
    return { flags, shareable: true };
  }

  const apiKey = API_KEY_ENV_NAMES.map((name) => environment[name]?.trim()).find(Boolean);
  const url = flagsUrl(environment);
  const payload = apiKey && url ? await askPosthog(apiKey, url, undecided) : null;
  let shareable = true;
  for (const flagKey of undecided) {
    const answer = readLaunchFlagAnswer(payload, flagKey);
    flags[flagKey] = answer === true;
    shareable &&= answer !== null;
  }
  if (!shareable && apiKey) {
    logger.warn('[GymMapSnapshot] Board launch flags fell back; serving the snapshot with Cache-Control: no-store');
  }
  return { flags, shareable };
}
