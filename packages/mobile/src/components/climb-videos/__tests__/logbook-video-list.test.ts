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

  it('waits for what the server says is posted there, so nothing has to come in between later', async () => {
    const rows = first();
    phone.clips.set('tue', [saved('tue-try')]);
    const loadMore = async () => ({ rows: [...rows, entry('tue')], hasMore: false });
    const list = tap(rows, 'mon', { loadMore, hasMore: true });
    list.loadMore();
    await soon();
    expect(keys(list)).toEqual(['mon-post']);
    serverSays('tue', 'tue-post');
    await soon();
    expect(keys(list)).toEqual(['mon-post', 'tue-post', 'attempt-tue-try']);
  });

  it('goes on with what this phone has when no answer comes', async () => {
    vi.useFakeTimers();
    const rows = first();
    phone.clips.set('tue', [saved('tue-try')]);
    const loadMore = async () => ({ rows: [...rows, entry('tue')], hasMore: false });
    const list = tap(rows, 'mon', { loadMore, hasMore: true });
    list.loadMore();
    await vi.advanceTimersByTimeAsync(2_900);
    expect(keys(list)).toEqual(['mon-post']);
    await vi.advanceTimersByTimeAsync(200);
    expect(keys(list)).toEqual(['mon-post', 'attempt-tue-try']);
  });

  it('holds a log that is here already to the same rule', async () => {
    const rows = [...first(), entry('tue')];
    phone.clips.set('tue', [saved('tue-try')]);
    const list = tap(rows, 'mon');
    expect([keys(list), list.now().rest]).toEqual([['mon-post'], 'coming']);
    list.loadMore();
    serverSays('tue', 'tue-post');
    await soon();
    expect([keys(list), list.now().rest]).toEqual([['mon-post', 'tue-post', 'attempt-tue-try'], 'all']);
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
