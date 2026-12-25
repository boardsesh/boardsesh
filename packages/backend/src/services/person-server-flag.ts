import { FEATURE_FLAG_OVERRIDES_ENV, parseFeatureFlagOverrides } from '@boardsesh/analytics';

/**
 * A server flag PostHog evaluates per person: the same question the app asks
 * for the signed-in climber, asked by the backend for a `users.id`
 * (docs/operations/feature-flags.md). `cnc-packs` and
 * `logbook-import-onboarding` are built on it.
 *
 * In order:
 *
 * 1. `FEATURE_FLAG_OVERRIDES` naming the flag decides, on or off.
 * 2. No PostHog project key, or a POSTHOG_HOST that is not https (loopback
 *    http aside): off.
 * 3. PostHog's answer for this distinct id, kept 60 s. An answer that leaves
 *    the flag out is off.
 * 4. No usable answer (timeout after 1.5 s, non-2xx, unreadable body, PostHog
 *    reporting errors or a quota limit): off, and nothing is cached, so the
 *    next call asks again.
 *
 * Fails closed. Never throws.
 */

const FLAG_TIMEOUT_MS = 1_500;
const FLAG_CACHE_MS = 60_000;
const MAX_CACHE_ENTRIES = 1_000;
const DEFAULT_POSTHOG_HOST = 'https://us.i.posthog.com';
const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

export type PersonServerFlag = {
  /** Whether the flag is on for this distinct id. Never throws. */
  isEnabledFor: (distinctId: string) => Promise<boolean>;
  /**
   * The answer without waiting, for code that holds row locks: the override,
   * else the last answer PostHog gave for this id, even a stale one. Null when
   * there is none. A stale or missing answer starts a refresh in the
   * background, so the next call usually knows. Never throws.
   */
  answerNow: (distinctId: string) => boolean | null;
  resetForTests: () => void;
};

function isRecord(payload: unknown): payload is Record<string, unknown> {
  return typeof payload === 'object' && payload !== null && !Array.isArray(payload);
}

function readAnswer(flagKey: string, payload: unknown): boolean | null {
  if (!isRecord(payload)) {
    return null;
  }
  const { flags, featureFlags, errorsWhileComputingFlags, quotaLimited } = payload;
  if (errorsWhileComputingFlags === true) {
    return null;
  }
  const detail = isRecord(flags) ? flags[flagKey] : undefined;
  if (isRecord(detail) && detail.failed === true) {
    return null;
  }
  if (isRecord(detail) && typeof detail.enabled === 'boolean') {
    return detail.enabled;
  }
  const legacy = isRecord(featureFlags) ? featureFlags[flagKey] : undefined;
  if (typeof legacy === 'boolean') {
    return legacy;
  }
  // A variant name means the person is in the flag.
  if (typeof legacy === 'string' && legacy.length > 0) {
    return true;
  }
  if (Array.isArray(quotaLimited) && quotaLimited.length > 0) {
    return null;
  }
  return isRecord(flags) || isRecord(featureFlags) ? false : null;
}

function flagsUrl(): URL | null {
  try {
    const host = process.env.POSTHOG_HOST?.trim() || DEFAULT_POSTHOG_HOST;
    const url = new URL(`${host.replace(/\/+$/, '')}/flags/?v=2`);
    if (url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTNAMES.has(url.hostname))) {
      return url;
    }
  } catch {
    // An invalid deployment configuration reads as off.
  }
  return null;
}

async function askPosthog(flagKey: string, distinctId: string, apiKey: string, url: URL): Promise<boolean | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FLAG_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: apiKey,
        distinct_id: distinctId,
        // A property sent with the request beats one stored on the person, so a
        // `distinct_id` property someone set on their own person cannot match.
        person_properties: { distinct_id: distinctId },
        flag_keys_to_evaluate: [flagKey],
        geoip_disable: true,
      }),
      // A redirect could carry the project token somewhere else.
      redirect: 'error',
      signal: controller.signal,
    });
    return response.ok ? readAnswer(flagKey, await response.json()) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function createPersonServerFlag(flagKey: string): PersonServerFlag {
  const answers = new Map<string, { enabled: boolean; expiresAt: number }>();
  const pending = new Map<string, Promise<boolean>>();

  function remember(cacheKey: string, enabled: boolean): void {
    answers.delete(cacheKey);
    if (answers.size >= MAX_CACHE_ENTRIES) {
      const oldest = answers.keys().next().value;
      if (oldest !== undefined) {
        answers.delete(oldest);
      }
    }
    answers.set(cacheKey, { enabled, expiresAt: Date.now() + FLAG_CACHE_MS });
  }

  /** The override's answer, or the cache key and endpoint to ask; null when the flag reads as off. */
  function locate(distinctId: string): { override: boolean } | { cacheKey: string; apiKey: string; url: URL } | null {
    if (!distinctId || distinctId.trim() !== distinctId) {
      return null;
    }
    const override = parseFeatureFlagOverrides(process.env[FEATURE_FLAG_OVERRIDES_ENV])[flagKey];
    if (override !== undefined) {
      return { override };
    }
    const apiKey = process.env.POSTHOG_PROJECT_KEY?.trim() || process.env.NEXT_PUBLIC_POSTHOG_KEY?.trim();
    const url = flagsUrl();
    if (!apiKey || !url) {
      return null;
    }
    return { cacheKey: JSON.stringify([apiKey, url.href, distinctId]), apiKey, url };
  }

  function answerNow(distinctId: string): boolean | null {
    const target = locate(distinctId);
    if (target === null) {
      return false;
    }
    if ('override' in target) {
      return target.override;
    }
    const cached = answers.get(target.cacheKey);
    if (!cached || cached.expiresAt <= Date.now()) {
      void isEnabledFor(distinctId);
    }
    return cached ? cached.enabled : null;
  }

  async function isEnabledFor(distinctId: string): Promise<boolean> {
    const target = locate(distinctId);
    if (target === null) {
      return false;
    }
    if ('override' in target) {
      return target.override;
    }
    const { cacheKey, apiKey, url } = target;
    const cached = answers.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.enabled;
    }
    const inFlight = pending.get(cacheKey);
    if (inFlight) {
      return inFlight;
    }
    // A flood of distinct accounts cannot create unbounded concurrent flag requests.
    if (pending.size >= MAX_CACHE_ENTRIES) {
      return false;
    }
    const request = askPosthog(flagKey, distinctId, apiKey, url)
      .then((enabled) => {
        if (enabled === null) {
          answers.delete(cacheKey);
          return false;
        }
        remember(cacheKey, enabled);
        return enabled;
      })
      .finally(() => pending.delete(cacheKey));
    pending.set(cacheKey, request);
    return request;
  }

  return {
    isEnabledFor,
    answerNow,
    resetForTests: () => {
      answers.clear();
      pending.clear();
    },
  };
}
