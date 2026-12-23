import { FEATURE_FLAG_OVERRIDES_ENV, parseFeatureFlagOverrides } from '@boardsesh/analytics';
import { logger } from '../utils/logger';

/**
 * A server flag that is one switch for the whole service, not a per-account
 * rollout: PostHog evaluates it for the fixed id `system:<flag>`. The
 * `directory-reports` and `directory-setup-suggestions` flags are built on it
 * (docs/product/directory-reports.md, docs/operations/feature-flags.md).
 *
 * In order:
 *
 * 1. `FEATURE_FLAG_OVERRIDES` naming the flag decides, on or off, in every
 *    environment. `<flag>` turns it on (tests, a laptop, the lever for
 *    production); `<flag>=false` is the kill switch.
 * 2. No PostHog project key: off.
 * 3. PostHog's answer for the fixed id `system:<flag>`, kept 60 s. Turn the
 *    flag on with a plain 100% release condition: a condition on a person
 *    property or a cohort never matches this id. An answer that leaves the
 *    flag out (it was deleted, or never created) is off.
 * 4. No answer (timeout, non-2xx, unreadable body, PostHog reporting errors
 *    while it evaluated): the last answer stands for one more interval (60 s),
 *    so one slow request does not flap the flag; after that, off until PostHog
 *    answers again. With no last answer, off.
 *
 * Fails closed. The answer is read in two ways: `isEnabled()` awaits a fresh
 * answer when the cached one is stale, and `enabledNow()` reads the cached
 * answer without waiting (inside a transaction that holds row locks, where a
 * PostHog round trip must not run).
 */

const DEFAULT_POSTHOG_HOST = 'https://us.i.posthog.com';
const API_KEY_ENV_NAMES = ['POSTHOG_PROJECT_KEY', 'NEXT_PUBLIC_POSTHOG_KEY'] as const;
const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);
const FLAG_TIMEOUT_MS = 1_500;
export const SYSTEM_SERVER_FLAG_CACHE_MS = 60_000;

export type FlagEnvironment = Record<string, string | undefined>;

/**
 * Where a flag's answer came from. `override`: `FEATURE_FLAG_OVERRIDES`.
 * `posthog`: PostHog evaluated the flag. The rest read as off, and none is a
 * decision anyone made: `flag-missing` (PostHog answered without the flag: it
 * was never created, renamed, or the key is another project's), `no-api-key`,
 * `invalid-host` (POSTHOG_HOST is not https), `no-answer` (timeout, non-2xx,
 * unreadable body, errors while computing). `carried`: PostHog did not answer
 * and the last real answer stands for one more interval.
 */
export type SystemServerFlagSource =
  | 'override'
  | 'posthog'
  | 'flag-missing'
  | 'no-api-key'
  | 'invalid-host'
  | 'no-answer'
  | 'carried';

export interface SystemServerFlagResolution {
  enabled: boolean;
  source: SystemServerFlagSource;
}

export type SystemServerFlag = {
  /** The PostHog flag key. */
  key: string;
  /** True or false when PostHog answered for the flag, false when its answer leaves the flag out, null when unusable. */
  readAnswer: (payload: unknown) => boolean | null;
  /** Whether the flag is on. Awaits PostHog (at most 1.5 s) when the cached answer is stale. Never throws. */
  isEnabled: (environment?: FlagEnvironment) => Promise<boolean>;
  /** `isEnabled`, and where the answer came from. Never throws. */
  resolve: (environment?: FlagEnvironment) => Promise<SystemServerFlagResolution>;
  /**
   * Whether the flag is on, from the override or the cached answer, without
   * waiting. Safe inside a transaction. A stale cache starts a refresh in the
   * background and answers with what it has (off when it has nothing).
   */
  enabledNow: (environment?: FlagEnvironment) => boolean;
  /**
   * Read the first answer (at most 1.5 s), then re-read it every 30 s, half the
   * cache's lifetime, whatever the cache holds: the cached answer never goes
   * stale between reads, so `isEnabled()` never waits on PostHog after boot.
   * Returns the stop function.
   */
  startRefresh: () => Promise<() => void>;
  resetForTests: () => void;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

type PosthogFlagsResponse = {
  flags?: Record<string, { enabled?: unknown } | undefined>;
  featureFlags?: Record<string, unknown>;
  errorsWhileComputingFlags?: unknown;
};

function readApiKey(environment: FlagEnvironment): string | null {
  for (const name of API_KEY_ENV_NAMES) {
    const apiKey = environment[name]?.trim();
    if (apiKey) {
      return apiKey;
    }
  }
  return null;
}

function flagsUrl(environment: FlagEnvironment): URL | null {
  const host = environment.POSTHOG_HOST?.trim() || DEFAULT_POSTHOG_HOST;
  let url: URL;
  try {
    url = new URL(`${host.replace(/\/+$/, '')}/flags/?v=2`);
  } catch {
    return null;
  }
  if (url.protocol === 'https:') {
    return url;
  }
  return url.protocol === 'http:' && LOOPBACK_HOSTNAMES.has(url.hostname) ? url : null;
}

/**
 * A system flag: one answer for the whole service, evaluated for
 * `system:<flagKey>`, or for `distinctId` when given (a fixed probe id, see
 * `contribution-points` launch probe in contribution-points/read-flag.ts).
 * `logLabel` prefixes the one outage warning, and `outageConsequence` says
 * what stays off while PostHog doesn't answer.
 */
export function createSystemServerFlag(options: {
  flagKey: string;
  logLabel: string;
  outageConsequence: string;
  booleanOnly?: boolean;
  /** Another fixed id to ask for, when `system:<flagKey>` won't do. Never a person's. */
  distinctId?: `system:${string}`;
}): SystemServerFlag {
  const { flagKey, distinctId = `system:${flagKey}` } = options;

  /**
   * The answer the reads use. `carried` marks the last answer kept through an
   * outage: it stands for one interval, and the next outage turns the flag off.
   */
  let cachedAnswer: {
    enabled: boolean;
    expiresAt: number;
    carried: boolean;
    source: SystemServerFlagSource;
  } | null = null;
  let refreshInFlight: Promise<boolean> | null = null;
  let outageLogged = false;

  function readOverride(environment: FlagEnvironment): boolean | undefined {
    const raw = environment[FEATURE_FLAG_OVERRIDES_ENV];
    if (!options.booleanOnly) {
      return parseFeatureFlagOverrides(raw)[flagKey];
    }
    let enabled: boolean | undefined;
    for (const entry of raw?.split(',') ?? []) {
      const [key, ...parts] = entry.trim().split('=');
      if (key.trim() === flagKey) {
        enabled = parts.length === 0 || parts.join('=').trim() === 'true';
      }
    }
    return enabled;
  }

  function readAnswer(payload: unknown): boolean | null {
    return readDetailedAnswer(payload)?.enabled ?? null;
  }

  /** `readAnswer`, and whether the answer left the flag out (which reads as off). */
  function readDetailedAnswer(payload: unknown): { enabled: boolean; missing: boolean } | null {
    if (!isRecord(payload)) {
      return null;
    }
    const { flags, featureFlags, errorsWhileComputingFlags } = payload as PosthogFlagsResponse;
    const detail = flags?.[flagKey];
    if (options.booleanOnly) {
      if (errorsWhileComputingFlags === true) {
        return { enabled: false, missing: false };
      }
      if (isRecord(flags) && Object.hasOwn(flags, flagKey)) {
        return { enabled: isRecord(detail) && detail.enabled === true, missing: false };
      }
      const known = isRecord(featureFlags) && Object.hasOwn(featureFlags, flagKey);
      return { enabled: isRecord(featureFlags) && featureFlags[flagKey] === true, missing: !known };
    }
    if (detail && typeof detail.enabled === 'boolean') {
      return { enabled: detail.enabled, missing: false };
    }
    const legacy = featureFlags?.[flagKey];
    if (typeof legacy === 'boolean') {
      return { enabled: legacy, missing: false };
    }
    if (typeof legacy === 'string') {
      return { enabled: legacy.length > 0, missing: false };
    }
    if (errorsWhileComputingFlags === true) {
      return null;
    }
    // A well-formed answer without the flag: it does not exist, so it is off.
    return isRecord(flags) || isRecord(featureFlags) ? { enabled: false, missing: true } : null;
  }

  async function askPosthog(apiKey: string, url: URL): Promise<{ enabled: boolean; missing: boolean } | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FLAG_TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: apiKey,
          distinct_id: distinctId,
          flag_keys_to_evaluate: [flagKey],
          geoip_disable: true,
        }),
        redirect: 'error',
        signal: controller.signal,
      });
      if (!response.ok) {
        return null;
      }
      return readDetailedAnswer(await response.json());
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function refresh(environment: FlagEnvironment): Promise<boolean> {
    const apiKey = readApiKey(environment);
    const url = flagsUrl(environment);
    if (!apiKey || !url) {
      // A settled answer, as before: off, and not an outage.
      outageLogged = false;
      cachedAnswer = {
        enabled: false,
        expiresAt: Date.now() + SYSTEM_SERVER_FLAG_CACHE_MS,
        carried: false,
        source: apiKey ? 'invalid-host' : 'no-api-key',
      };
      return false;
    }
    const answer = await askPosthog(apiKey, url);
    if (answer === null) {
      if (!outageLogged) {
        outageLogged = true;
        logger.warn(`[${options.logLabel}] Could not read the ${flagKey} flag; ${options.outageConsequence}`);
      }
      // Keep a real answer for one more interval rather than flapping off on one
      // slow request. An answer already carried once, or none at all: off.
      const carryOver = !options.booleanOnly && cachedAnswer !== null && !cachedAnswer.carried && cachedAnswer.enabled;
      cachedAnswer = {
        enabled: carryOver,
        expiresAt: Date.now() + SYSTEM_SERVER_FLAG_CACHE_MS,
        carried: true,
        source: carryOver ? 'carried' : 'no-answer',
      };
      return carryOver;
    }
    outageLogged = false;
    cachedAnswer = {
      enabled: answer.enabled,
      expiresAt: Date.now() + SYSTEM_SERVER_FLAG_CACHE_MS,
      carried: false,
      source: answer.missing ? 'flag-missing' : 'posthog',
    };
    return answer.enabled;
  }

  function refreshOnce(environment: FlagEnvironment): Promise<boolean> {
    if (!refreshInFlight) {
      refreshInFlight = refresh(environment).finally(() => {
        refreshInFlight = null;
      });
    }
    return refreshInFlight;
  }

  async function isEnabled(environment: FlagEnvironment = process.env): Promise<boolean> {
    const override = readOverride(environment);
    if (override !== undefined) {
      return override;
    }
    if (cachedAnswer && cachedAnswer.expiresAt > Date.now()) {
      return cachedAnswer.enabled;
    }
    return refreshOnce(environment);
  }

  async function resolve(environment: FlagEnvironment = process.env): Promise<SystemServerFlagResolution> {
    const override = readOverride(environment);
    if (override !== undefined) {
      return { enabled: override, source: 'override' };
    }
    if (!cachedAnswer || cachedAnswer.expiresAt <= Date.now()) {
      await refreshOnce(environment);
    }
    // refresh() always leaves an answer behind; the fallback only satisfies the type.
    return cachedAnswer
      ? { enabled: cachedAnswer.enabled, source: cachedAnswer.source }
      : { enabled: false, source: 'no-answer' };
  }

  function enabledNow(environment: FlagEnvironment = process.env): boolean {
    const override = readOverride(environment);
    if (override !== undefined) {
      return override;
    }
    if (!cachedAnswer || cachedAnswer.expiresAt <= Date.now()) {
      void refreshOnce(environment);
    }
    return cachedAnswer?.enabled ?? false;
  }

  async function startRefresh(): Promise<() => void> {
    await isEnabled();
    // Refresh on every tick, not only once the cache has expired: a refresh
    // that answered after its tick would leave the next tick a fresh cache to
    // skip, and the answer stale for about 30 s of every 90 s.
    const interval = setInterval(() => {
      if (readOverride(process.env) === undefined) {
        void refreshOnce(process.env);
      }
    }, SYSTEM_SERVER_FLAG_CACHE_MS / 2);
    interval.unref();
    return () => clearInterval(interval);
  }

  function resetForTests(): void {
    cachedAnswer = null;
    refreshInFlight = null;
    outageLogged = false;
  }

  return { key: flagKey, readAnswer, isEnabled, resolve, enabledNow, startRefresh, resetForTests };
}
