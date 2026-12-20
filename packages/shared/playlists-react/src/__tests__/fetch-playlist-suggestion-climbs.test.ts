import { describe, it, expect, vi, afterEach } from 'vitest';
import type { Climb } from '@boardsesh/queue';
import {
  drainPlaylistPages,
  fetchPlaylistSuggestionClimbs,
  fetchPlaylistTrackPage,
  isAbortError,
  MAX_PLAYLIST_QUEUE_REPLACE_PAGES,
  MAX_PLAYLIST_TRACK_PAGES,
  PLAYLIST_PAGE_MAX_ATTEMPTS,
  PLAYLIST_RATE_LIMIT_MAX_WAIT_MS,
  PLAYLIST_SUGGESTION_REFRESH_PAGE_SIZE,
} from '../fetch-playlist-suggestion-climbs';

function makeClimb(uuid: string): Climb {
  return {
    uuid,
    name: `Climb ${uuid}`,
    frames: '',
    setter_username: 'test',
    angle: 40,
    ascensionist_count: 0,
    difficulty: '6a/V3',
    quality_average: '3',
    stars: 3,
    difficulty_error: '0',
    benchmark_difficulty: null,
  };
}

/** `pageSize` fresh climbs whose uuids are unique to `page`. */
function makePage(page: number, pageSize: number): Climb[] {
  return Array.from({ length: pageSize }, (_, index) => makeClimb(`p${page}-c${index}`));
}

/** A graphql-request `ClientError`-shaped rate limit, the shape the screens actually throw. */
function makeRateLimitError(retryAfterSeconds: number): Error {
  const error = new Error(`Rate limit exceeded. Try again in ${retryAfterSeconds} seconds.`);
  return Object.assign(error, {
    response: {
      errors: [
        {
          message: `Rate limit exceeded. Try again in ${retryAfterSeconds} seconds.`,
          extensions: { code: 'RATE_LIMITED', operation: 'smartPlaylist', retryAfterSeconds },
        },
      ],
    },
  });
}

function makeTransportError(): TypeError {
  return new TypeError('Network request failed');
}

/** Records `(ms, signal)` and resolves immediately so the suite stays fast. */
function makeImmediateSleep() {
  return vi.fn(async (_ms: number, _signal: AbortSignal) => {});
}

const neverRetryable = () => false;
const noRateLimit = () => null;

afterEach(() => {
  vi.useRealTimers();
});

describe('drainPlaylistPages', () => {
  it('stops at maxPages when the server keeps claiming there is more', async () => {
    const fetchPage = vi.fn(async ({ page }: { page: number }) => ({
      climbs: makePage(page, 100),
      hasMore: true,
    }));

    const result = await drainPlaylistPages({
      fetchPage,
      signal: new AbortController().signal,
      pageSize: 100,
      maxPages: MAX_PLAYLIST_QUEUE_REPLACE_PAGES,
      isRetryable: neverRetryable,
      parseRetryAfterSeconds: noRateLimit,
      sleep: makeImmediateSleep(),
    });

    expect(fetchPage).toHaveBeenCalledTimes(MAX_PLAYLIST_QUEUE_REPLACE_PAGES);
    expect(result.stopReason).toBe('page-cap');
    expect(result.pagesFetched).toBe(MAX_PLAYLIST_QUEUE_REPLACE_PAGES);
    expect(result.climbs).toHaveLength(MAX_PLAYLIST_QUEUE_REPLACE_PAGES * 100);
  });

  // Replays the server defect fixed in 52d9a631f: past the recommendation offset
  // clamp the resolver re-served the SAME page with `hasMore: true` forever. The
  // client must not need a correct server to terminate.
  it('stops on no-progress when the server re-serves a page it already sent', async () => {
    const fetchPage = vi.fn(async ({ page }: { page: number }) => ({
      // Pages 0-4 are fresh; page 5 onward re-serves page 4, forever.
      climbs: makePage(Math.min(page, 4), 10),
      hasMore: true,
    }));

    const result = await drainPlaylistPages({
      fetchPage,
      signal: new AbortController().signal,
      pageSize: 10,
      maxPages: 50,
      isRetryable: neverRetryable,
      parseRetryAfterSeconds: noRateLimit,
      sleep: makeImmediateSleep(),
    });

    expect(result.stopReason).toBe('no-progress');
    expect(result.pagesFetched).toBe(6);
    expect(fetchPage).toHaveBeenCalledTimes(6);
    const uuids = result.climbs.map((climb) => climb.uuid);
    expect(new Set(uuids).size).toBe(uuids.length);
    expect(uuids).toHaveLength(50);
  });

  it('stops on no-progress for an empty page that still claims hasMore', async () => {
    const fetchPage = vi.fn(async () => ({ climbs: [], hasMore: true }));

    const result = await drainPlaylistPages({
      fetchPage,
      signal: new AbortController().signal,
      pageSize: 100,
      maxPages: 30,
      isRetryable: neverRetryable,
      parseRetryAfterSeconds: noRateLimit,
      sleep: makeImmediateSleep(),
    });

    expect(result.stopReason).toBe('no-progress');
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  // An empty playlist legitimately returns nothing and says so. That must stay
  // 'complete', because the mobile #3891 empty-fetch canary is gated on it.
  it('treats an empty final page as complete, not no-progress', async () => {
    const fetchPage = vi.fn(async () => ({ climbs: [], hasMore: false }));

    const result = await drainPlaylistPages({
      fetchPage,
      signal: new AbortController().signal,
      pageSize: 100,
      maxPages: 30,
      isRetryable: neverRetryable,
      parseRetryAfterSeconds: noRateLimit,
      sleep: makeImmediateSleep(),
    });

    expect(result.stopReason).toBe('complete');
    expect(result.climbs).toEqual([]);
  });

  it('retries a transport error once and completes', async () => {
    const sleep = makeImmediateSleep();
    const fetchPage = vi
      .fn<(args: { page: number }) => Promise<{ climbs: Climb[]; hasMore: boolean }>>()
      .mockResolvedValueOnce({ climbs: makePage(0, 2), hasMore: true })
      .mockRejectedValueOnce(makeTransportError())
      .mockResolvedValueOnce({ climbs: makePage(1, 2), hasMore: false });

    const result = await drainPlaylistPages({
      fetchPage,
      signal: new AbortController().signal,
      pageSize: 2,
      maxPages: 30,
      isRetryable: (error) => error instanceof TypeError,
      parseRetryAfterSeconds: noRateLimit,
      sleep,
      random: () => 0,
    });

    expect(result.stopReason).toBe('complete');
    expect(result.climbs).toHaveLength(4);
    // Page 1 was issued twice: 3 calls for 2 pages.
    expect(fetchPage).toHaveBeenCalledTimes(3);
    expect(fetchPage.mock.calls[1]?.[0].page).toBe(1);
    expect(fetchPage.mock.calls[2]?.[0].page).toBe(1);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  // THE test. `smart-playlists.ts:350` throws a plain `Error('User not found')`
  // for a broken profile. Retrying that buys nothing and doubles the time to the
  // same toast, so a non-transport error must fail on the first attempt.
  it('does NOT retry a non-transport error', async () => {
    const sleep = makeImmediateSleep();
    const fetchPage = vi
      .fn<(args: { page: number }) => Promise<{ climbs: Climb[]; hasMore: boolean }>>()
      .mockResolvedValueOnce({ climbs: makePage(0, 2), hasMore: true })
      .mockRejectedValue(new Error('User not found'));

    await expect(
      drainPlaylistPages({
        fetchPage,
        signal: new AbortController().signal,
        pageSize: 2,
        maxPages: 30,
        isRetryable: (error) => error instanceof TypeError,
        parseRetryAfterSeconds: noRateLimit,
        sleep,
      }),
    ).rejects.toThrow('User not found');

    // Page 0 once, page 1 once. No retry of page 1.
    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('gives up after PLAYLIST_PAGE_MAX_ATTEMPTS on a persistent transport error', async () => {
    const sleep = makeImmediateSleep();
    const fetchPage = vi.fn(async () => {
      throw makeTransportError();
    });

    await expect(
      drainPlaylistPages({
        fetchPage,
        signal: new AbortController().signal,
        pageSize: 100,
        maxPages: 30,
        isRetryable: () => true,
        parseRetryAfterSeconds: noRateLimit,
        sleep,
      }),
    ).rejects.toThrow('Network request failed');

    expect(fetchPage).toHaveBeenCalledTimes(PLAYLIST_PAGE_MAX_ATTEMPTS);
    expect(sleep).toHaveBeenCalledTimes(PLAYLIST_PAGE_MAX_ATTEMPTS - 1);
  });

  it('waits out a short RATE_LIMITED and re-issues the same page', async () => {
    const sleep = makeImmediateSleep();
    const fetchPage = vi
      .fn<(args: { page: number }) => Promise<{ climbs: Climb[]; hasMore: boolean }>>()
      .mockRejectedValueOnce(makeRateLimitError(2))
      .mockResolvedValueOnce({ climbs: makePage(0, 2), hasMore: false });

    const result = await drainPlaylistPages({
      fetchPage,
      signal: new AbortController().signal,
      pageSize: 2,
      maxPages: 30,
      isRetryable: neverRetryable,
      parseRetryAfterSeconds: (error) => parseRetryAfterSecondsForTest(error),
      sleep,
      random: () => 0,
    });

    expect(result.stopReason).toBe('complete');
    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep.mock.calls[0]?.[0]).toBe(2000);
  });

  it('fails fast on a RATE_LIMITED that asks for longer than the ceiling', async () => {
    const sleep = makeImmediateSleep();
    const fetchPage = vi.fn(async () => {
      throw makeRateLimitError(46);
    });

    await expect(
      drainPlaylistPages({
        fetchPage,
        signal: new AbortController().signal,
        pageSize: 100,
        maxPages: 30,
        isRetryable: () => true,
        parseRetryAfterSeconds: (error) => parseRetryAfterSecondsForTest(error),
        sleep,
      }),
    ).rejects.toThrow(/Rate limit exceeded/);

    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
    expect(46_000).toBeGreaterThan(PLAYLIST_RATE_LIMIT_MAX_WAIT_MS);
  });

  it.each([
    {
      order: 'transport then rate limit',
      errors: [makeTransportError(), makeRateLimitError(1)],
      expectedWaits: [600, 1000],
    },
    {
      order: 'rate limit then transport',
      errors: [makeRateLimitError(1), makeTransportError()],
      expectedWaits: [1000, 600],
    },
  ])('recovers from $order without spending the other retry budget', async ({ errors, expectedWaits }) => {
    const sleep = makeImmediateSleep();
    const fetchPage = vi
      .fn<(args: { page: number }) => Promise<{ climbs: Climb[]; hasMore: boolean }>>()
      .mockRejectedValueOnce(errors[0])
      .mockRejectedValueOnce(errors[1])
      .mockResolvedValueOnce({ climbs: makePage(0, 2), hasMore: false });

    const result = await drainPlaylistPages({
      fetchPage,
      signal: new AbortController().signal,
      pageSize: 2,
      maxPages: 20,
      isRetryable: (error) => error instanceof TypeError,
      parseRetryAfterSeconds: parseRetryAfterSecondsForTest,
      sleep,
      random: () => 0,
    });

    expect(result.stopReason).toBe('complete');
    expect(result.pagesFetched).toBe(1);
    expect(result.climbs).toEqual(makePage(0, 2));
    expect(fetchPage.mock.calls.map(([{ page }]) => page)).toEqual([0, 0, 0]);
    expect(sleep.mock.calls.map(([waitMs]) => waitMs)).toEqual(expectedWaits);
  });

  it.each([
    {
      exhaustedClass: 'transport',
      errors: [makeTransportError(), makeRateLimitError(1), makeTransportError()],
    },
    {
      exhaustedClass: 'rate limit',
      errors: [makeRateLimitError(1), makeTransportError(), makeRateLimitError(1)],
    },
  ])('stops when the $exhaustedClass retry is exhausted after mixed failures', async ({ errors }) => {
    const sleep = makeImmediateSleep();
    const fetchPage = vi
      .fn<(args: { page: number }) => Promise<{ climbs: Climb[]; hasMore: boolean }>>()
      .mockRejectedValueOnce(errors[0])
      .mockRejectedValueOnce(errors[1])
      .mockRejectedValueOnce(errors[2])
      .mockResolvedValueOnce({ climbs: makePage(0, 2), hasMore: false });

    await expect(
      drainPlaylistPages({
        fetchPage,
        signal: new AbortController().signal,
        pageSize: 2,
        maxPages: 20,
        // A spent rate-limit retry cannot fall back to this permissive predicate.
        isRetryable: () => true,
        parseRetryAfterSeconds: parseRetryAfterSecondsForTest,
        sleep,
      }),
    ).rejects.toBe(errors[2]);

    expect(fetchPage).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it('does not spend the transport retry on repeated short rate limits', async () => {
    const sleep = makeImmediateSleep();
    const rateLimitError = makeRateLimitError(1);
    const fetchPage = vi
      .fn<(args: { page: number }) => Promise<{ climbs: Climb[]; hasMore: boolean }>>()
      .mockRejectedValueOnce(rateLimitError)
      .mockRejectedValueOnce(rateLimitError)
      .mockResolvedValueOnce({ climbs: makePage(0, 2), hasMore: false });

    await expect(
      drainPlaylistPages({
        fetchPage,
        signal: new AbortController().signal,
        pageSize: 100,
        maxPages: 30,
        isRetryable: () => true,
        parseRetryAfterSeconds: parseRetryAfterSecondsForTest,
        sleep,
      }),
    ).rejects.toBe(rateLimitError);

    expect(fetchPage).toHaveBeenCalledTimes(PLAYLIST_PAGE_MAX_ATTEMPTS);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it('resets both retry budgets for each page', async () => {
    const sleep = makeImmediateSleep();
    const fetchPage = vi
      .fn<(args: { page: number }) => Promise<{ climbs: Climb[]; hasMore: boolean }>>()
      .mockRejectedValueOnce(makeTransportError())
      .mockRejectedValueOnce(makeRateLimitError(1))
      .mockResolvedValueOnce({ climbs: makePage(0, 2), hasMore: true })
      .mockRejectedValueOnce(makeRateLimitError(1))
      .mockRejectedValueOnce(makeTransportError())
      .mockResolvedValueOnce({ climbs: makePage(1, 2), hasMore: false });

    const result = await drainPlaylistPages({
      fetchPage,
      signal: new AbortController().signal,
      pageSize: 2,
      maxPages: 20,
      isRetryable: (error) => error instanceof TypeError,
      parseRetryAfterSeconds: parseRetryAfterSecondsForTest,
      sleep,
      random: () => 0,
    });

    expect(result.stopReason).toBe('complete');
    expect(result.pagesFetched).toBe(2);
    expect(result.climbs).toHaveLength(4);
    expect(fetchPage.mock.calls.map(([{ page }]) => page)).toEqual([0, 0, 0, 1, 1, 1]);
    expect(sleep.mock.calls.map(([waitMs]) => waitMs)).toEqual([600, 1000, 1000, 600]);
  });

  it('reports a caller-requested stop as caller-stop, not the runaway page cap', async () => {
    const fetchPage = vi.fn(async ({ page }: { page: number }) => ({
      climbs: makePage(page, 10),
      hasMore: true,
    }));

    const result = await drainPlaylistPages({
      fetchPage,
      signal: new AbortController().signal,
      pageSize: 10,
      maxPages: 20,
      isRetryable: neverRetryable,
      parseRetryAfterSeconds: noRateLimit,
      sleep: makeImmediateSleep(),
      stopAfterPage: () => true,
    });

    // A consumer that mistook this for 'page-cap' would ship bogus runaway-bound
    // telemetry for a stop it asked for itself.
    expect(result.stopReason).toBe('caller-stop');
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it('drops a uuid repeated inside a single page', async () => {
    const duplicated = makeClimb('dupe');
    const fetchPage = vi.fn(async () => ({
      climbs: [duplicated, makeClimb('other'), duplicated],
      hasMore: false,
    }));

    const result = await drainPlaylistPages({
      fetchPage,
      signal: new AbortController().signal,
      pageSize: 10,
      maxPages: 20,
      isRetryable: neverRetryable,
      parseRetryAfterSeconds: noRateLimit,
      sleep: makeImmediateSleep(),
    });

    expect(result.climbs.map((climb) => climb.uuid)).toEqual(['dupe', 'other']);
  });

  it('rejects with an AbortError from a page without retrying it', async () => {
    const sleep = makeImmediateSleep();
    const abortError = new Error('aborted');
    abortError.name = 'AbortError';
    const fetchPage = vi.fn(async () => {
      throw abortError;
    });

    await expect(
      drainPlaylistPages({
        fetchPage,
        signal: new AbortController().signal,
        pageSize: 100,
        maxPages: 30,
        // Deliberately permissive: abort must win over the retry predicate.
        isRetryable: () => true,
        parseRetryAfterSeconds: noRateLimit,
        sleep,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });

    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  // The expo/fetch shape. `FetchError` sets no `name` and prefixes the message
  // with "fetch failed:", which `isTransportNetworkError` matches — so an abort
  // would be classified as a retryable transport blip and, once the attempt
  // budget refused the retry, surface as a hard failure for a cancellation the
  // caller requested. Only the signal is authoritative.
  it('treats a cancelled request as an abort even when the error carries no AbortError marker', async () => {
    const sleep = makeImmediateSleep();
    const controller = new AbortController();
    const fetchPage = vi.fn(async () => {
      controller.abort();
      // No `name`, message shaped exactly like expo/fetch's FetchError.
      throw new Error('fetch failed: The operation was aborted.');
    });

    await expect(
      drainPlaylistPages({
        fetchPage,
        signal: controller.signal,
        pageSize: 100,
        maxPages: 20,
        // Deliberately permissive: this is the predicate that would misfire.
        isRetryable: () => true,
        parseRetryAfterSeconds: noRateLimit,
        sleep,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });

    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  // Without this, an aborted activation resolves seconds later and stomps a queue
  // the climber has already moved on from.
  it('aborts during the default sleep, clears its timer and never resolves late', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const fetchPage = vi.fn(async () => {
      throw makeTransportError();
    });

    const drainPromise = drainPlaylistPages({
      fetchPage,
      signal: controller.signal,
      pageSize: 100,
      maxPages: 30,
      isRetryable: () => true,
      parseRetryAfterSeconds: noRateLimit,
      // No `sleep` override: this exercises the real abortable sleep.
    });
    const settled = drainPromise.then(
      () => 'resolved' as const,
      (error: unknown) => (isAbortError(error) ? ('aborted' as const) : ('rejected' as const)),
    );

    // Let the first fetchPage rejection land and the retry sleep start.
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(1);

    controller.abort();
    await vi.advanceTimersByTimeAsync(5000);

    await expect(settled).resolves.toBe('aborted');
    expect(vi.getTimerCount()).toBe(0);
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it('does not fetch anything when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchPage = vi.fn(async () => ({ climbs: makePage(0, 2), hasMore: true }));

    const result = await drainPlaylistPages({
      fetchPage,
      signal: controller.signal,
      pageSize: 2,
      maxPages: 30,
      isRetryable: neverRetryable,
      parseRetryAfterSeconds: noRateLimit,
      sleep: makeImmediateSleep(),
    });

    expect(fetchPage).not.toHaveBeenCalled();
    expect(result.stopReason).toBe('aborted');
    expect(result.climbs).toEqual([]);
  });
});

describe('fetchPlaylistSuggestionClimbs', () => {
  it("keeps its 10-page cap, and treats it as the track's end", async () => {
    const fetchPage = vi.fn(async ({ page }: { page: number }) => ({
      climbs: makePage(page, 1),
      hasMore: true,
    }));

    const { climbs, nextPage } = await fetchPlaylistSuggestionClimbs({
      activatedClimbUuid: 'not-in-this-list',
      signal: new AbortController().signal,
      fetchPage,
      pageSize: 1,
    });

    expect(fetchPage).toHaveBeenCalledTimes(MAX_PLAYLIST_TRACK_PAGES);
    expect(climbs).toHaveLength(10);
    expect(fetchPage.mock.calls[0]?.[0]).toMatchObject({ page: 0, pageSize: 1 });
    // The server still has more, but the first 1,000 climbs are as far as a track goes.
    expect(nextPage).toBeNull();
  });

  it('defaults to the shared refresh page size', async () => {
    const fetchPage = vi.fn(async (_args: { page: number; pageSize: number; signal: AbortSignal }) => ({
      climbs: makePage(0, 1),
      hasMore: false,
    }));

    await fetchPlaylistSuggestionClimbs({
      activatedClimbUuid: 'p0-c0',
      signal: new AbortController().signal,
      fetchPage,
    });

    expect(fetchPage.mock.calls[0]?.[0]).toMatchObject({ pageSize: PLAYLIST_SUGGESTION_REFRESH_PAGE_SIZE });
  });

  it('stops once maxClimbsAfterActivated climbs follow the activated climb', async () => {
    // Page 0 holds the activated climb; every later page adds 10 more after it.
    const fetchPage = vi.fn(async ({ page }: { page: number }) => ({
      climbs: page === 0 ? [makeClimb('activated'), ...makePage(0, 9)] : makePage(page, 10),
      hasMore: true,
    }));

    const { climbs, nextPage } = await fetchPlaylistSuggestionClimbs({
      activatedClimbUuid: 'activated',
      signal: new AbortController().signal,
      fetchPage,
      pageSize: 10,
      maxPages: 100,
      maxClimbsAfterActivated: 25,
    });

    // 9 after the activated climb on page 0, +10 on page 1, +10 on page 2 = 29 >= 25.
    expect(fetchPage).toHaveBeenCalledTimes(3);
    expect(climbs).toHaveLength(30);
    // A head start, not a cap: the track carries on from page 3 (issue #6664).
    expect(nextPage).toBe(3);
  });

  it('does not count climbs loaded before the activated climb is seen', async () => {
    const fetchPage = vi.fn(async ({ page }: { page: number }) => ({
      climbs: page === 2 ? [makeClimb('activated'), ...makePage(2, 9)] : makePage(page, 10),
      hasMore: true,
    }));

    await fetchPlaylistSuggestionClimbs({
      activatedClimbUuid: 'activated',
      signal: new AbortController().signal,
      fetchPage,
      pageSize: 10,
      maxPages: 100,
      maxClimbsAfterActivated: 25,
    });

    // Pages 0 and 1 are "before"; counting starts on page 2 (9), then 10, then 10.
    expect(fetchPage).toHaveBeenCalledTimes(5);
  });

  it('does not double-count a page that was retried', async () => {
    const sleep = makeImmediateSleep();
    let page1Attempts = 0;
    const fetchPage = vi.fn(async ({ page }: { page: number }) => {
      if (page === 1) {
        page1Attempts += 1;
        if (page1Attempts === 1) {
          throw makeTransportError();
        }
      }
      return {
        climbs: page === 0 ? [makeClimb('activated'), ...makePage(0, 9)] : makePage(page, 10),
        hasMore: true,
      };
    });

    const { climbs } = await fetchPlaylistSuggestionClimbs({
      activatedClimbUuid: 'activated',
      signal: new AbortController().signal,
      fetchPage,
      pageSize: 10,
      maxPages: 100,
      maxClimbsAfterActivated: 25,
      isRetryable: (error) => error instanceof TypeError,
      sleep,
    });

    // Same stop point as the un-retried run above: page 2 tips it over 25.
    // 4 calls = 3 pages + 1 retry.
    expect(fetchPage).toHaveBeenCalledTimes(4);
    expect(climbs).toHaveLength(30);
  });

  it('stops mid-drain when the signal aborts between pages', async () => {
    const controller = new AbortController();
    const fetchPage = vi.fn(async ({ page }: { page: number }) => {
      if (page === 1) {
        controller.abort();
      }
      return { climbs: makePage(page, 10), hasMore: true };
    });

    const { climbs } = await fetchPlaylistSuggestionClimbs({
      activatedClimbUuid: 'nope',
      signal: controller.signal,
      fetchPage,
      pageSize: 10,
      maxPages: 100,
    });

    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(climbs).toHaveLength(20);
  });

  it('reports no next page when the list ended inside the first load', async () => {
    const fetchPage = vi.fn(async () => ({ climbs: [makeClimb('activated'), makeClimb('after')], hasMore: false }));

    const load = await fetchPlaylistSuggestionClimbs({
      activatedClimbUuid: 'activated',
      signal: new AbortController().signal,
      fetchPage,
    });

    expect(load.nextPage).toBeNull();
  });

  it('carries the list total from the first page that reports one', async () => {
    const fetchPage = vi.fn(async () => ({ climbs: [makeClimb('activated')], hasMore: false, totalCount: 1 }));

    const load = await fetchPlaylistSuggestionClimbs({
      activatedClimbUuid: 'activated',
      signal: new AbortController().signal,
      fetchPage,
    });

    expect(load.total).toBe(1);
  });

  it('drops the total when a page repeated a climb, because positions shifted', async () => {
    const fetchPage = vi.fn(async ({ page }: { page: number }) => ({
      climbs: page === 0 ? [makeClimb('activated'), makeClimb('x')] : [makeClimb('x'), makeClimb('y')],
      hasMore: page === 0,
      totalCount: 4,
    }));

    const load = await fetchPlaylistSuggestionClimbs({
      activatedClimbUuid: 'activated',
      signal: new AbortController().signal,
      fetchPage,
      pageSize: 2,
    });

    expect(load.climbs.map(({ uuid }) => uuid)).toEqual(['activated', 'x', 'y']);
    expect(load).not.toHaveProperty('total');
  });
});

// Issue #6664: a track used to stop for good about 250 climbs past the tapped
// one. It now asks for one more page whenever the climber nears its end.
describe('fetchPlaylistTrackPage', () => {
  it('pages past the first load, one page per call', async () => {
    const pageSize = 100;
    const fetchPage = vi.fn(async ({ page }: { page: number }) => ({
      climbs: makePage(page, pageSize),
      hasMore: true,
      totalCount: 900,
    }));
    const first = await fetchPlaylistSuggestionClimbs({
      activatedClimbUuid: 'p0-c0',
      signal: new AbortController().signal,
      fetchPage,
    });
    // The head start: 300 climbs, 299 of them past the tapped one.
    expect(first.climbs).toHaveLength(300);
    expect(first.nextPage).toBe(3);
    fetchPage.mockClear();

    const fourth = await fetchPlaylistTrackPage({
      page: first.nextPage ?? -1,
      signal: new AbortController().signal,
      fetchPage,
    });

    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(fetchPage.mock.calls[0]?.[0]).toMatchObject({ page: 3, pageSize });
    expect(fourth.climbs.map(({ uuid }) => uuid)).toEqual(makePage(3, pageSize).map(({ uuid }) => uuid));
    expect(fourth.nextPage).toBe(4);
    expect(fourth.totalCount).toBe(900);
  });

  it('ends the track on the last page the server has', async () => {
    const fetchPage = vi.fn(async ({ page }: { page: number }) => ({ climbs: makePage(page, 5), hasMore: false }));

    const load = await fetchPlaylistTrackPage({ page: 4, signal: new AbortController().signal, fetchPage });

    expect(load.climbs).toHaveLength(5);
    expect(load.nextPage).toBeNull();
    // The list itself ended, so its count still fits the track.
    expect(load.cappedBeforeListEnd).toBe(false);
  });

  it('stops at the 1,000-climb bound even when the server has more', async () => {
    const fetchPage = vi.fn(async ({ page }: { page: number }) => ({ climbs: makePage(page, 100), hasMore: true }));

    const last = await fetchPlaylistTrackPage({
      page: MAX_PLAYLIST_TRACK_PAGES - 1,
      signal: new AbortController().signal,
      fetchPage,
    });
    expect(last.nextPage).toBeNull();
    // The server had more: the track is now shorter than the list it counts.
    expect(last.cappedBeforeListEnd).toBe(true);

    const past = await fetchPlaylistTrackPage({
      page: MAX_PLAYLIST_TRACK_PAGES,
      signal: new AbortController().signal,
      fetchPage,
    });
    expect(past).toEqual({ climbs: [], nextPage: null, cappedBeforeListEnd: true });
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it('ends the track on an empty page that still claims more', async () => {
    const fetchPage = vi.fn(async () => ({ climbs: [], hasMore: true }));

    const load = await fetchPlaylistTrackPage({ page: 2, signal: new AbortController().signal, fetchPage });

    expect(load.nextPage).toBeNull();
  });

  it('retries a transport error once, like the drain', async () => {
    const sleep = makeImmediateSleep();
    const fetchPage = vi
      .fn()
      .mockRejectedValueOnce(makeTransportError())
      .mockResolvedValueOnce({ climbs: makePage(3, 2), hasMore: false });

    const load = await fetchPlaylistTrackPage({
      page: 3,
      signal: new AbortController().signal,
      fetchPage,
      isRetryable: (error) => error instanceof TypeError,
      sleep,
    });

    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(load.climbs).toHaveLength(2);
  });

  it('rejects with an AbortError when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchPage = vi.fn();

    await expect(fetchPlaylistTrackPage({ page: 1, signal: controller.signal, fetchPage })).rejects.toSatisfy(
      isAbortError,
    );
    expect(fetchPage).not.toHaveBeenCalled();
  });
});

/**
 * Local stand-in for `parseRateLimitError` from `@boardsesh/graphql-client`.
 * The drainer takes the predicate as a parameter precisely so this package needs
 * no dependency on it; the mobile hook injects the real one.
 */
function parseRetryAfterSecondsForTest(error: unknown): number | null {
  if (typeof error !== 'object' || error === null) {
    return null;
  }
  const response = (error as { response?: { errors?: unknown } }).response;
  if (!response || !Array.isArray(response.errors)) {
    return null;
  }
  for (const entry of response.errors as Array<{ extensions?: { code?: unknown; retryAfterSeconds?: unknown } }>) {
    if (entry?.extensions?.code === 'RATE_LIMITED' && typeof entry.extensions.retryAfterSeconds === 'number') {
      return entry.extensions.retryAfterSeconds;
    }
  }
  return null;
}
