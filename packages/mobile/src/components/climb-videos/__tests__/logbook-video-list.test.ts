import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keys, phone, serverSays, soon, startOver } from './own-library';

import { saved } from '../../../lib/climb-videos/__tests__/saved';
import type { LogbookGroupUnit } from '../../you/logbook-list-rows';
import { ownRowVideosNow } from '../log-videos-now';
import { logbookVideos } from '../logbook-video-list';

// A tap in the climber's own logbook, and all that a swipe reaches from there.

const entry = (uuid: string, ...repeats: string[]) =>
  ({
    uuid,
    groupItems: repeats.length > 0 ? [uuid, ...repeats].map((each) => ({ uuid: each })) : undefined,
  }) as unknown as LogbookGroupUnit;
type Page = { rows: readonly LogbookGroupUnit[]; hasMore: boolean };
const noMore = async (): Promise<Page> => ({ rows: [], hasMore: false });

type Opening = { loadMore?: () => Promise<Page>; hasMore?: boolean; pictures?: 'all' | 'saved' };
function tap(rows: readonly LogbookGroupUnit[], uuid: string, opening: Opening = {}) {
  const { loadMore = noMore, hasMore = false, pictures = 'all' } = opening;
  const tapped = rows.find((row) => row.uuid === uuid) ?? entry(uuid);
  const logs = tapped.groupItems?.map((log) => log.uuid) ?? [uuid];
  const videos = ownRowVideosNow(logs, pictures === 'all');
  if (!videos) {
    throw new Error('No picture to tap');
  }
  const seeAttempts = () => () => {};
  return logbookVideos({ owner: 'alex', rows, hasMore, loadMore, pictures, tapped, videos, seeAttempts });
}
/** A page of the logbook without a single video. */
const empty = (name: string) => {
  serverSays(name);
  return entry(name);
};

beforeEach(startOver);
afterEach(() => vi.useRealTimers());

describe('the videos of a logbook', () => {
  /** Three logs with videos, and one without in between. */
  const three = () => {
    serverSays('mon', 'mon-post');
    serverSays('tue', 'tue-post');
    serverSays('wed');
    serverSays('thu');
    phone.clips.set('tue', [saved('tue-old', { recordedAt: 1 }), saved('tue-new', { recordedAt: 2 })]);
    phone.clips.set('thu', [saved('thu-try')]);
    return ['mon', 'tue', 'wed', 'thu'].map((uuid) => entry(uuid));
  };

  it('has every log in the order of the list, posted before private, and starts at the one they tapped', () => {
    const list = tap(three(), 'tue');
    expect(keys(list)).toEqual(['mon-post', 'tue-post', 'attempt-tue-new', 'attempt-tue-old', 'attempt-thu-try']);
    expect(list.start).toBe(1);
    expect(list.now()).toMatchObject({ rest: 'all', canLoad: false });
  });

  it('starts at the first video of the tapped log, also at either end', () => {
    expect(tap(three(), 'mon').start).toBe(0);
    expect(tap(three(), 'thu').start).toBe(4);
  });

  it('has all logs behind a row for repeats, and each video once', () => {
    serverSays('one', 'video');
    serverSays('two');
    phone.clips.set('two', [saved('try')]);
    const list = tap([entry('one', 'two'), entry('two')], 'one');
    expect(keys(list)).toEqual(['video', 'attempt-try']);
  });

  it('opens a row that is not in the list any more by itself, and goes nowhere from there', () => {
    three();
    serverSays('old', 'old-post');
    phone.clips.set('old', [saved('old-try')]);
    const list = tap(
      ['mon', 'tue'].map((uuid) => entry(uuid)),
      'old',
      { hasMore: true },
    );
    expect([keys(list), list.start]).toEqual([['old-post', 'attempt-old-try'], 0]);
    expect(list.now()).toMatchObject({ rest: 'all', canLoad: false });
  });

  it('leads to My attempts from an attempt, and from a posted video only for one that is on no page', () => {
    serverSays('mon', 'mon-post');
    serverSays('tue', 'tue-post');
    phone.clips.set('mon', [saved('counted')]);
    phone.clips.set('tue', [saved('somewhere', { postId: 'elsewhere' })]);
    const { pages } = tap([entry('mon'), entry('tue')], 'mon').now();
    expect(pages.map(({ seeAttempts }) => seeAttempts !== null)).toEqual([false, true, true]);
  });

  it('is only what is on this phone for one who can not watch posted videos', () => {
    phone.clips.set('mon', [saved('mon-try')]);
    phone.clips.set('tue', [saved('tue-try')]);
    const list = tap([entry('mon'), entry('tue')], 'mon', { pictures: 'saved' });
    expect([keys(list), list.now().rest]).toEqual([['attempt-mon-try', 'attempt-tue-try'], 'all']);
  });
});

describe('the next page of the logbook', () => {
  const first = () => {
    serverSays('mon', 'mon-post');
    return [entry('mon')];
  };

  it('is asked for once, and only adds videos after the last known one', async () => {
    const rows = first();
    serverSays('tue', 'tue-post');
    // A log that was saved meanwhile is on top now. It waits for the next visit.
    serverSays('new', 'new-post');
    const loadMore = vi.fn(async () => ({ rows: [entry('new'), ...rows, entry('tue')], hasMore: false }));
    const list = tap(rows, 'mon', { loadMore, hasMore: true });
    expect(list.now()).toMatchObject({ rest: 'coming', canLoad: true });
    list.loadMore();
    list.loadMore();
    expect(list.now().canLoad).toBe(false);
    await soon();
    expect(loadMore).toHaveBeenCalledOnce();
    expect(keys(list)).toEqual(['mon-post', 'tue-post']);
    expect(list.now().rest).toBe('all');
    list.loadMore();
    await soon();
    expect(loadMore).toHaveBeenCalledOnce();
  });

  it('has a private attempt at once, and what turns out to be posted there goes after it', async () => {
    const rows = first();
    phone.clips.set('tue', [saved('tue-try')]);
    const loadMore = async () => ({ rows: [...rows, entry('tue')], hasMore: false });
    const list = tap(rows, 'mon', { loadMore, hasMore: true });
    list.loadMore();
    await soon();
    expect([keys(list), list.now().rest]).toEqual([['mon-post', 'attempt-tue-try'], 'coming']);
    serverSays('tue', 'tue-post');
    await soon();
    expect([keys(list), list.now().rest]).toEqual([['mon-post', 'attempt-tue-try', 'tue-post'], 'all']);
  });

  it('goes as far as the answers do: a row that waits holds back itself and the rows after it', async () => {
    const rows = first();
    const more = ['one', 'two', 'three', 'four'].map((uuid) => entry(uuid));
    phone.clips.set('one', [saved('one-try')]);
    // Its attempt was posted, and only the server knows where that is now.
    phone.clips.set('two', [saved('two-try', { postId: 'two-post' })]);
    phone.clips.set('three', [saved('three-try')]);
    const list = tap(rows, 'mon', {
      loadMore: async () => ({ rows: [...rows, ...more], hasMore: true }),
      hasMore: true,
    });
    list.loadMore();
    await soon();
    expect(keys(list)).toEqual(['mon-post', 'attempt-one-try']);
    // The last page has a spinner, and nothing is asked for twice.
    expect(list.now()).toMatchObject({ rest: 'coming', canLoad: false });
    serverSays('two', 'two-post');
    await soon();
    expect(keys(list)).toEqual(['mon-post', 'attempt-one-try', 'two-post', 'attempt-three-try']);
    serverSays('four', 'four-post');
    await soon();
    expect(keys(list).at(-1)).toBe('four-post');
    expect(list.now()).toMatchObject({ rest: 'coming', canLoad: true });
  });

  it('goes on after three seconds without an answer, and still has a posted video that turns up later', async () => {
    vi.useFakeTimers();
    const rows = first();
    phone.clips.set('wed', [saved('wed-try')]);
    const loadMore = async () => ({ rows: [...rows, entry('tue'), entry('wed')], hasMore: false });
    const list = tap(rows, 'mon', { loadMore, hasMore: true });
    const heard = vi.fn();
    const close = list.subscribe(heard);
    list.loadMore();
    await vi.advanceTimersByTimeAsync(2_900);
    expect([keys(list), list.now().rest]).toEqual([['mon-post'], 'coming']);
    await vi.advanceTimersByTimeAsync(200);
    expect([keys(list), list.now().rest]).toEqual([['mon-post', 'attempt-wed-try'], 'all']);
    heard.mockClear();
    serverSays('tue', 'tue-post');
    expect(keys(list)).toEqual(['mon-post', 'attempt-wed-try', 'tue-post']);
    expect(heard).toHaveBeenCalledOnce();
    // Not once the player is closed.
    close();
    serverSays('wed', 'wed-post');
    expect(keys(list)).toHaveLength(3);
  });

  it('takes the same rule for logs that are here already, and for the one they tapped', () => {
    phone.clips.set('mon', [saved('mon-try')]);
    phone.clips.set('wed', [saved('wed-try')]);
    const list = tap([entry('mon'), entry('tue'), entry('wed')], 'mon');
    expect([keys(list), list.now().rest]).toEqual([['attempt-mon-try'], 'coming']);
    list.subscribe(() => {});
    serverSays('mon', 'mon-post');
    serverSays('tue');
    expect([keys(list), list.now().rest]).toEqual([['attempt-mon-try', 'mon-post', 'attempt-wed-try'], 'coming']);
    serverSays('wed');
    expect(list.now().rest).toBe('all');
  });

  it('adds what the server names later on logs above the tapped one at the end, so nothing moves', () => {
    phone.clips.set('mon', [saved('mon-try')]);
    serverSays('tue', 'tue-post');
    const list = tap([entry('sun'), entry('mon'), entry('tue')], 'tue');
    expect([keys(list), list.start, list.now().rest]).toEqual([['attempt-mon-try', 'tue-post'], 1, 'coming']);
    list.subscribe(() => {});
    serverSays('mon', 'mon-post');
    serverSays('sun', 'sun-post');
    expect([keys(list), list.now().rest]).toEqual([['attempt-mon-try', 'tue-post', 'mon-post', 'sun-post'], 'all']);
  });

  it('finds the videos of repeats that the next page adds to a row that is there already', async () => {
    serverSays('mon', 'mon-post');
    serverSays('mon-again', 'again-post');
    serverSays('tue', 'tue-post');
    phone.clips.set('mon-again', [saved('again-try')]);
    // With Combine repeats on, the logs of one row can be split over two pages.
    const loadMore = async () => ({ rows: [entry('mon', 'mon-again'), entry('tue')], hasMore: false });
    const list = tap([entry('mon')], 'mon', { loadMore, hasMore: true });
    list.loadMore();
    await soon();
    expect([keys(list), list.now().rest]).toEqual([['mon-post', 'again-post', 'attempt-again-try', 'tue-post'], 'all']);
  });

  it('waits for the server on such a repeat as on any other log, and adds its posted video when it comes', async () => {
    serverSays('mon', 'mon-post');
    serverSays('tue', 'tue-post');
    const loadMore = async () => ({ rows: [entry('mon', 'mon-again'), entry('tue')], hasMore: false });
    const list = tap([entry('mon')], 'mon', { loadMore, hasMore: true });
    list.loadMore();
    await soon();
    expect(keys(list)).toEqual(['mon-post']);
    serverSays('mon-again', 'again-post');
    await soon();
    expect([keys(list), list.now().rest]).toEqual([['mon-post', 'again-post', 'tue-post'], 'all']);
  });

  it('is not the same video twice when an attempt is there before its own post', async () => {
    vi.useFakeTimers();
    const rows = first();
    phone.clips.set('tue', [saved('tue-try', { postId: 'tue-post' })]);
    const loadMore = async () => ({ rows: [...rows, entry('tue')], hasMore: false });
    const list = tap(rows, 'mon', { loadMore, hasMore: true });
    list.subscribe(() => {});
    list.loadMore();
    await vi.advanceTimersByTimeAsync(3_100);
    serverSays('tue', 'tue-post');
    expect(keys(list)).toEqual(['mon-post', 'attempt-tue-try']);
  });

  it('looks three pages of logs without a video further, and then waits to be asked', async () => {
    let rows = first();
    const loadMore = vi.fn(async () => {
      rows = [...rows, empty(`empty-${rows.length}`)];
      return { rows, hasMore: true };
    });
    const list = tap(rows, 'mon', { loadMore, hasMore: true });
    list.loadMore();
    await soon();
    expect(loadMore).toHaveBeenCalledTimes(3);
    expect(list.now()).toMatchObject({ rest: 'paused', canLoad: false });
    list.loadMore();
    await soon();
    expect(loadMore).toHaveBeenCalledTimes(6);
  });

  it('can be asked for again when it did not load', async () => {
    const rows = first();
    serverSays('tue', 'tue-post');
    const loadMore = vi
      .fn<() => Promise<Page>>()
      .mockRejectedValueOnce(new Error('No signal'))
      .mockResolvedValue({ rows: [...rows, entry('tue')], hasMore: false });
    const list = tap(rows, 'mon', { loadMore, hasMore: true });
    list.loadMore();
    await soon();
    expect(list.now()).toMatchObject({ rest: 'failed', canLoad: false });
    list.loadMore();
    await soon();
    expect([keys(list), list.now().rest]).toEqual([['mon-post', 'tue-post'], 'all']);
  });

  it('ends when the logbook is another list by now', async () => {
    serverSays('other', 'other-post');
    const loadMore = async () => ({ rows: [entry('other')], hasMore: true });
    const list = tap(first(), 'mon', { loadMore, hasMore: true });
    list.loadMore();
    await soon();
    expect([keys(list), list.now().rest]).toEqual([['mon-post'], 'all']);
  });
});
