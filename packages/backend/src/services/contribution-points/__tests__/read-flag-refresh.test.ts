/**
 * The background refresh boot starts (`startContributionPointsFlagRefresh`,
 * index.ts): it keeps all three whole-service answers warm, so a profile that
 * selects the public rung never waits on PostHog for them in steady state.
 * Stubbed PostHog answers every system id on.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  __resetContributionPointsFlagForTests,
  readPublicStandingServiceState,
  startContributionPointsFlagRefresh,
} from '../read-flag';

const SYSTEM_IDS = [
  'system:contribution-points',
  'system:contribution-points-public',
  'system:contribution-points-public-signed-out',
];
const fetchMock = vi.fn<typeof fetch>();

function askedDistinctIds(): string[] {
  return fetchMock.mock.calls.map(([, init]) => {
    const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { distinct_id?: string };
    return body.distinct_id ?? '';
  });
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
  it('reads all three whole-service answers before boot goes on', async () => {
    const stop = await startContributionPointsFlagRefresh();
    try {
      expect(askedDistinctIds().sort()).toEqual([...SYSTEM_IDS].sort());
      fetchMock.mockClear();
      expect(await readPublicStandingServiceState()).toBe('launched');
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      stop();
    }
  });

  it('re-reads all three before a request finds them stale, until stopped', async () => {
    const stop = await startContributionPointsFlagRefresh();
    fetchMock.mockClear();
    // Past the 60 s cache: the background refresh has re-read every answer.
    await vi.advanceTimersByTimeAsync(61_000);
    expect(new Set(askedDistinctIds())).toEqual(new Set(SYSTEM_IDS));
    fetchMock.mockClear();
    expect(await readPublicStandingServiceState()).toBe('launched');
    expect(fetchMock).not.toHaveBeenCalled();

    stop();
    await vi.advanceTimersByTimeAsync(180_000);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
