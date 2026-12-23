/**
 * The background refresh boot starts (`startContributionPointsFlagRefresh`,
 * index.ts): it re-reads the three whole-service answers and the launch probe
 * on every 30 s tick, so a profile that selects the public rung never waits on
 * PostHog for them after boot. Stubbed PostHog answers every system id on,
 * after 200 ms: a refresh that answers after its tick must not leave the next
 * tick a fresh cache to skip.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  CONTRIBUTION_POINTS_LAUNCH_PROBE_ID,
  __resetContributionPointsFlagForTests,
  readPublicStandingServiceState,
  startContributionPointsFlagRefresh,
} from '../read-flag';

const SYSTEM_IDS = [
  'system:contribution-points',
  'system:contribution-points-public',
  'system:contribution-points-public-signed-out',
  CONTRIBUTION_POINTS_LAUNCH_PROBE_ID,
];
const POSTHOG_LATENCY_MS = 200;
const fetchMock = vi.fn<typeof fetch>();

function askedDistinctIds(): string[] {
  return fetchMock.mock.calls.map(([, init]) => {
    const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { distinct_id?: string };
    return body.distinct_id ?? '';
  });
}

/** Boot: start the refresh and let PostHog's first answers arrive. */
async function boot(): Promise<() => void> {
  const started = startContributionPointsFlagRefresh();
  await vi.advanceTimersByTimeAsync(POSTHOG_LATENCY_MS);
  return started;
}

/**
 * Read the service state without letting any timer run: it settles only if
 * every answer is cached, and then asks PostHog nothing.
 */
async function readWithoutWaiting(): Promise<{ launched: boolean; fetched: number }> {
  const before = fetchMock.mock.calls.length;
  let launched = false;
  void readPublicStandingServiceState().then((state) => {
    launched = state === 'launched';
  });
  await vi.advanceTimersByTimeAsync(0);
  return { launched, fetched: fetchMock.mock.calls.length - before };
}

beforeEach(() => {
  __resetContributionPointsFlagForTests();
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('FEATURE_FLAG_OVERRIDES', '');
  vi.stubEnv('POSTHOG_PROJECT_KEY', 'project-key');
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', undefined);
  vi.stubEnv('POSTHOG_HOST', 'https://us.i.posthog.com');
  fetchMock.mockReset().mockImplementation(async (_url, init) => {
    const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
      distinct_id?: string;
      flag_keys_to_evaluate?: string[];
    };
    const [flagKey = ''] = body.flag_keys_to_evaluate ?? [];
    const enabled = SYSTEM_IDS.includes(body.distinct_id ?? '');
    await new Promise((resolve) => setTimeout(resolve, POSTHOG_LATENCY_MS));
    return new Response(JSON.stringify({ flags: { [flagKey]: { enabled } } }), { status: 200 });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  __resetContributionPointsFlagForTests();
});

describe('startContributionPointsFlagRefresh', () => {
  it('reads all four answers before boot goes on', async () => {
    const stop = await boot();
    try {
      expect(askedDistinctIds().sort()).toEqual([...SYSTEM_IDS].sort());
      expect(await readWithoutWaiting()).toEqual({ launched: true, fetched: 0 });
    } finally {
      stop();
    }
  });

  it('re-reads all four on every tick, so a request never finds them stale', async () => {
    const stop = await boot();
    fetchMock.mockClear();
    // Past two full cache lifetimes, checked every 5 s: with a 200 ms PostHog,
    // refreshing only an expired cache left about 30 s of every 90 s stale.
    for (let elapsed = 0; elapsed < 180_000; elapsed += 5_000) {
      await vi.advanceTimersByTimeAsync(5_000);
      expect(await readWithoutWaiting()).toEqual({ launched: true, fetched: 0 });
    }
    // One re-read of each answer per 30 s tick.
    const asked = askedDistinctIds();
    for (const distinctId of SYSTEM_IDS) {
      expect(asked.filter((askedId) => askedId === distinctId)).toHaveLength(6);
    }

    stop();
    fetchMock.mockClear();
    await vi.advanceTimersByTimeAsync(180_000);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
