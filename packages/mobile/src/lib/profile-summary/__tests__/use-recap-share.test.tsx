// @vitest-environment jsdom
// Sharing the recap image: what the link request asks for, what the climber sees when it fails,
// that a server with no signing secret hides Share for the launch, and one `Recap Shared` per try.
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  highlight: null as ReturnType<typeof vi.fn> | null,
  offline: false,
  requests: [] as unknown[],
  linkError: null as unknown,
  shareError: null as unknown,
  outcome: 'opened' as 'opened' | 'shared' | 'dismissed',
  /** Holds the share open until the test resolves it. */
  pending: null as Promise<void> | null,
  shared: [] as unknown[],
  tracked: [] as Array<[string, Record<string, unknown> | undefined]>,
  haptics: 0,
  reported: 0,
}));

vi.mock('../../../hooks/use-highlight-share', () => ({ useHighlightShare: () => fake.highlight }));
vi.mock('../../graphql/client', () => ({
  getHttpClient: () => ({
    request: async (_document: unknown, variables: unknown) => {
      fake.requests.push(variables);
      if (fake.linkError) {
        throw fake.linkError;
      }
      return { createProfileRecapShareLink: { url: 'https://api.example/og/profile-recap?sig=1', expiresAt: 'x' } };
    },
  }),
}));
vi.mock('../recap-share-image', () => ({
  shareRecapImage: async (input: unknown) => {
    fake.shared.push(input);
    await fake.pending;
    if (fake.shareError) {
      throw fake.shareError;
    }
    return fake.outcome;
  },
}));
vi.mock('../../connectivity/connectivity-store', () => ({
  getConnectivitySnapshot: () => ({ effectiveOffline: fake.offline }),
}));
vi.mock('../../analytics', () => ({
  track: (name: string, properties?: Record<string, unknown>) => fake.tracked.push([name, properties]),
}));
vi.mock('../../device-timezone', () => ({ getDeviceTimezone: () => 'Australia/Sydney' }));
vi.mock('../../auth-store', () => ({
  captureAuthCredentialGeneration: () => 7,
  isAuthCredentialGenerationCurrent: () => true,
}));
vi.mock('../../haptics', () => ({ hapticError: () => (fake.haptics += 1) }));
vi.mock('../../error-reporting', () => ({ reportHandledError: () => (fake.reported += 1) }));

import { resetRecapShareAvailability, useRecapShare, type RecapShareInput } from '../use-recap-share';

// The summary was read in Kiritimati; the device has since moved to Sydney.
const DECEMBER: RecapShareInput = {
  span: { month: '2026-12' },
  timeZone: 'Pacific/Kiritimati',
  boardType: 'kilter',
  story: { period: 'month', kind: 'full' },
  title: 'Your December recap',
};
const graphqlError = (code: string) => ({ response: { errors: [{ message: code, extensions: { code } }] } });
const recapShared = () => fake.tracked.filter(([name]) => name === 'Recap Shared');

async function shareOnce(input: RecapShareInput = DECEMBER) {
  const hook = renderHook(() => useRecapShare(input));
  act(() => hook.result.current.share());
  await waitFor(() => expect(hook.result.current.sharing).toBe(false));
  return hook;
}

beforeEach(() => {
  Object.assign(fake, {
    highlight: null,
    offline: false,
    requests: [],
    linkError: null,
    shareError: null,
    outcome: 'opened',
    pending: null,
    shared: [],
    tracked: [],
    haptics: 0,
    reported: 0,
  });
  resetRecapShareAvailability();
});

afterEach(() => {
  resetRecapShareAvailability();
});

describe('useRecapShare', () => {
  it('keeps native previews available when the legacy signed link cannot be created', async () => {
    fake.highlight = vi.fn().mockResolvedValueOnce('more').mockResolvedValueOnce('opened');
    fake.linkError = graphqlError('SERVICE_UNAVAILABLE');
    const first = await shareOnce();
    expect(first.result.current.available).toBe(true);
    expect(fake.highlight).toHaveBeenCalledWith({
      target: {
        kind: 'month',
        period: '2026-12',
        timeZone: DECEMBER.timeZone,
        boardType: 'kilter',
      },
    });
    await shareOnce({
      ...DECEMBER,
      span: { year: 2025 },
      story: { ...DECEMBER.story, period: 'year' },
      boardType: null,
    });
    expect(fake.highlight).toHaveBeenLastCalledWith({
      target: {
        kind: 'year',
        period: '2025',
        timeZone: DECEMBER.timeZone,
      },
    });
    expect(fake.requests).toHaveLength(1);
  });

  it("asks for the month in the summary's zone with the board filter, and shares the image", async () => {
    const { result } = await shareOnce();
    // The zone the recap was built in, not the device's zone now: the card must match the story.
    expect(fake.requests).toEqual([
      { input: { month: '2026-12', timeZone: 'Pacific/Kiritimati', boardType: 'kilter' } },
    ]);
    expect(fake.shared).toEqual([
      {
        url: 'https://api.example/og/profile-recap?sig=1',
        title: 'Your December recap',
        generation: 7,
        shouldOpen: expect.any(Function),
      },
    ]);
    expect(result.current.error).toBeNull();
    expect(recapShared()).toEqual([['Recap Shared', { period: 'month', kind: 'full', outcome: 'opened' }]]);
    expect(fake.haptics).toBe(0);
  });

  it('leaves the board out for every board', async () => {
    await shareOnce({ ...DECEMBER, boardType: null });
    expect(fake.requests).toEqual([{ input: { month: '2026-12', timeZone: 'Pacific/Kiritimati' } }]);
  });

  it('asks for a year card by its year, and names the year story', async () => {
    await shareOnce({ ...DECEMBER, span: { year: 2026 }, story: { period: 'year', kind: 'full' }, title: 'Your 2026' });
    expect(fake.requests).toEqual([{ input: { year: 2026, timeZone: 'Pacific/Kiritimati', boardType: 'kilter' } }]);
    expect(recapShared()).toEqual([['Recap Shared', { period: 'year', kind: 'full', outcome: 'opened' }]]);
  });

  it('passes on what the share sheet said', async () => {
    fake.outcome = 'dismissed';
    await shareOnce();
    expect(recapShared()).toEqual([['Recap Shared', { period: 'month', kind: 'full', outcome: 'dismissed' }]]);
  });

  it('says offline without asking the server', async () => {
    fake.offline = true;
    const { result } = await shareOnce();
    expect(fake.requests).toEqual([]);
    expect(result.current.error).toBe('offline');
    expect(fake.haptics).toBe(1);
    expect(recapShared()).toEqual([['Recap Shared', { period: 'month', kind: 'full', outcome: 'failed' }]]);
  });

  it('says rate limited after twenty a minute', async () => {
    fake.linkError = graphqlError('RATE_LIMITED');
    const { result } = await shareOnce();
    expect(result.current.error).toBe('rateLimited');
    expect(result.current.available).toBe(true);
    expect(fake.reported).toBe(0);
  });

  it('hides Share for the rest of the launch when the server cannot sign links', async () => {
    fake.linkError = graphqlError('SERVICE_UNAVAILABLE');
    const first = await shareOnce();
    expect(first.result.current).toMatchObject({ available: false, error: 'unavailable' });

    // A recap opened later in the same launch starts hidden and asks nothing.
    const later = renderHook(() => useRecapShare(DECEMBER));
    expect(later.result.current.available).toBe(false);
    act(() => later.result.current.share());
    expect(fake.requests).toHaveLength(1);
    expect(recapShared()).toHaveLength(1);
  });

  it('reports a failure it cannot name, and still sends one Recap Shared', async () => {
    fake.shareError = new Error('download failed');
    const { result } = await shareOnce();
    expect(result.current.error).toBe('failed');
    expect(fake.reported).toBe(1);
    expect(recapShared()).toEqual([['Recap Shared', { period: 'month', kind: 'full', outcome: 'failed' }]]);
  });

  it('opens no share sheet once the recap has closed, and still sends one Recap Shared', async () => {
    let finishDownload: () => void = () => {};
    fake.pending = new Promise<void>((resolve) => {
      finishDownload = resolve;
    });
    const hook = renderHook(() => useRecapShare(DECEMBER));
    act(() => hook.result.current.share());
    await waitFor(() => expect(fake.shared).toHaveLength(1));
    const { shouldOpen } = fake.shared[0] as { shouldOpen: () => boolean };
    expect(shouldOpen()).toBe(true);

    hook.unmount();
    expect(shouldOpen()).toBe(false);
    fake.outcome = 'dismissed';
    finishDownload();
    await waitFor(() =>
      expect(recapShared()).toEqual([['Recap Shared', { period: 'month', kind: 'full', outcome: 'dismissed' }]]),
    );
    expect(fake.haptics).toBe(0);
  });

  it('runs one share at a time', async () => {
    const hook = renderHook(() => useRecapShare(DECEMBER));
    act(() => {
      hook.result.current.share();
      hook.result.current.share();
    });
    await waitFor(() => expect(hook.result.current.sharing).toBe(false));
    expect(fake.requests).toHaveLength(1);
    expect(recapShared()).toHaveLength(1);
  });
});
