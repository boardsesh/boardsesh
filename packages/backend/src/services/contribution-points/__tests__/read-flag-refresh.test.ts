/**
 * The background refresh boot starts (`startContributionPointsFlagRefresh`,
 * index.ts): it reads the three whole-service answers before boot goes on and
 * keeps them fresh with the shared `startRefresh`, so a profile that selects
 * the public rung rarely waits on PostHog for them. Stubbed PostHog answers
 * every system id on, after 200 ms.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  __resetContributionPointsFlagForTests,
  isPublicStandingServiceOnFor,
  startContributionPointsFlagRefresh,
} from '../read-flag';

const SYSTEM_IDS = [
  'system:contribution-points',
  'system:contribution-points-public',
  'system:contribution-points-public-signed-out',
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
 * Read a signed-out viewer's whole-service answers without letting any timer
 * run: it settles only if all three are cached, and then asks PostHog nothing.
 */
async function readWithoutWaiting(): Promise<{ on: boolean; fetched: number }> {
  const before = fetchMock.mock.calls.length;
  let on = false;
  void isPublicStandingServiceOnFor(null).then((answer) => {
    on = answer;
  });
  await vi.advanceTimersByTimeAsync(0);
  return { on, fetched: fetchMock.mock.calls.length - before };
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
  it('reads all three answers before boot goes on', async () => {
    const stop = await boot();
    try {
      expect(askedDistinctIds().sort()).toEqual([...SYSTEM_IDS].sort());
      expect(await readWithoutWaiting()).toEqual({ on: true, fetched: 0 });
    } finally {
      stop();
    }
  });

  it('keeps re-reading all three until stopped', async () => {
    const stop = await boot();
    fetchMock.mockClear();
    await vi.advanceTimersByTimeAsync(180_000);
    const asked = askedDistinctIds();
    for (const distinctId of SYSTEM_IDS) {
      expect(asked).toContain(distinctId);
    }

    stop();
    fetchMock.mockClear();
    await vi.advanceTimersByTimeAsync(180_000);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
