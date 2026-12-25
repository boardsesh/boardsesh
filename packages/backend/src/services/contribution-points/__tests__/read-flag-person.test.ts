/**
 * The lock-safe per-person answers behind Community builder recording
 * (read-flag.ts): during QA the service-wide answer is on for everyone, and
 * only the per-person answer tells a tester from everyone else. Stubbed
 * PostHog: the service id and the tester answer on, any other climber off.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  __resetContributionPointsFlagForTests,
  contributorsRecordableNow,
  isContributionPointsHiddenNow,
  isContributionPointsReadEnabled,
} from '../read-flag';

const ON_FOR = new Set(['system:contribution-points', 'tester']);
const fetchMock = vi.fn<typeof fetch>();

function answerFor(init: RequestInit | undefined): Response {
  const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { distinct_id?: string };
  const enabled = ON_FOR.has(body.distinct_id ?? '');
  return new Response(JSON.stringify({ flags: { 'contribution-points': { enabled } } }), { status: 200 });
}

/** Let the background refreshes `answerNow` starts settle. */
async function settle(): Promise<void> {
  await vi.waitFor(() => expect(fetchMock.mock.results.every((result) => result.type !== 'incomplete')).toBe(true));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  __resetContributionPointsFlagForTests();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('FEATURE_FLAG_OVERRIDES', '');
  vi.stubEnv('POSTHOG_PROJECT_KEY', 'project-key');
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', undefined);
  vi.stubEnv('POSTHOG_HOST', 'https://us.i.posthog.com');
  fetchMock.mockReset().mockImplementation(async (_url, init) => answerFor(init));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  __resetContributionPointsFlagForTests();
});

describe('per-person answers that never wait', () => {
  it('reads an unknown climber as not hidden, asks in the background, then knows', async () => {
    expect(await isContributionPointsReadEnabled()).toBe(true);
    expect(isContributionPointsHiddenNow('other')).toBe(false);
    expect(isContributionPointsHiddenNow('tester')).toBe(false);
    await settle();
    expect(isContributionPointsHiddenNow('other')).toBe(true);
    expect(isContributionPointsHiddenNow('tester')).toBe(false);
    expect(contributorsRecordableNow('other')).toBe(false);
    expect(contributorsRecordableNow('tester')).toBe(true);
  });

  it('hides no one while the service-wide answer is off', async () => {
    ON_FOR.delete('system:contribution-points');
    try {
      expect(await isContributionPointsReadEnabled()).toBe(false);
      isContributionPointsHiddenNow('other');
      await settle();
      expect(isContributionPointsHiddenNow('other')).toBe(false);
      expect(contributorsRecordableNow('tester')).toBe(false);
    } finally {
      ON_FOR.add('system:contribution-points');
    }
  });

  it('follows FEATURE_FLAG_OVERRIDES for every climber', async () => {
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'contribution-points=true');
    expect(isContributionPointsHiddenNow('other')).toBe(false);
    expect(contributorsRecordableNow('other')).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
