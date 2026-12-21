import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  ANONYMOUS_FLAG_DISTINCT_ID,
  readLaunchFlagAnswer,
  resolveAnonymousBoardVisibility,
} from '../lib/gym-map-snapshot/anonymous-board-flags';

const FLAG = 'quantum-board';
const WITH_KEY = { POSTHOG_PROJECT_KEY: 'phc_test' };

function answerWith(payload: unknown, ok = true) {
  const fetchSpy = vi.fn(async () => new Response(JSON.stringify(payload), { status: ok ? 200 : 500 }));
  vi.stubGlobal('fetch', fetchSpy);
  return fetchSpy;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('readLaunchFlagAnswer', () => {
  it.each([
    [{ flags: { [FLAG]: { enabled: true } } }, true],
    [{ flags: { [FLAG]: { enabled: false } } }, false],
    [{ flags: { [FLAG]: { enabled: true, variant: 'test' } } }, false],
    [{ featureFlags: { [FLAG]: true } }, true],
    [{ featureFlags: { [FLAG]: 'control' } }, false],
    [{ flags: { [FLAG]: { enabled: true, failed: true } } }, null],
    [{ errorsWhileComputingFlags: true, flags: { [FLAG]: { enabled: true } } }, null],
    [{ flags: {} }, null],
    [null, null],
  ])('reads %o as %s', (payload, answer) => {
    expect(readLaunchFlagAnswer(payload, FLAG)).toBe(answer);
  });
});

describe('resolveAnonymousBoardVisibility', () => {
  it('lets FEATURE_FLAG_OVERRIDES decide without asking PostHog', async () => {
    const fetchSpy = answerWith({});
    const visibility = await resolveAnonymousBoardVisibility({ FEATURE_FLAG_OVERRIDES: `${FLAG}=true` }, [FLAG]);
    expect(visibility).toEqual({ flags: { [FLAG]: true }, shareable: true });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('asks once for the anonymous web identity and shares a decided answer', async () => {
    const fetchSpy = answerWith({ flags: { [FLAG]: { enabled: false } } });
    expect(await resolveAnonymousBoardVisibility(WITH_KEY, [FLAG])).toEqual({
      flags: { [FLAG]: false },
      shareable: true,
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.href).toBe('https://us.i.posthog.com/flags/?v=2');
    expect(JSON.parse(init.body as string)).toMatchObject({
      distinct_id: ANONYMOUS_FLAG_DISTINCT_ID,
      flag_keys_to_evaluate: [FLAG],
    });
    expect(init.redirect).toBe('error');
  });

  it.each([
    ['no PostHog key', {}, () => answerWith({ flags: { [FLAG]: { enabled: true } } })],
    ['a PostHog error', WITH_KEY, () => answerWith({}, false)],
    ['a failed flag', WITH_KEY, () => answerWith({ flags: { [FLAG]: { enabled: true, failed: true } } })],
    [
      'a network failure',
      WITH_KEY,
      () =>
        vi.stubGlobal(
          'fetch',
          vi.fn(async () => {
            throw new Error('offline');
          }),
        ),
    ],
    ['a plain-http host', { ...WITH_KEY, POSTHOG_HOST: 'http://flags.example.com' }, () => answerWith({})],
  ])('hides the gated board and is not shareable after %s', async (_label, environment, stubFetch) => {
    stubFetch();
    expect(await resolveAnonymousBoardVisibility(environment, [FLAG])).toEqual({
      flags: { [FLAG]: false },
      shareable: false,
    });
  });
});
