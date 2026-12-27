import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keys, phone, soon, startOver } from './own-library';

import type { Archive } from '../../../lib/attempts/archive';
import type { Attempt, AttemptQuery } from '../../../lib/attempts/types';
import { myRow } from '../../../lib/climb-videos/__tests__/fixture';
import { saved } from '../../../lib/climb-videos/__tests__/saved';
import type { ClimbVideo } from '../../../lib/video-post/climb-video-requests';
import { postFates } from '../../../lib/climb-videos/post-fates';
import { climbVideos } from '../climb-video-list';
import { ownVideosNow } from '../log-videos-now';

// A tap on one of the climber's own logs in the play drawer: all of their videos of that climb, and no other.

const climb = { boardName: 'kilter', climbUuid: 'climb-1' };
let library: Attempt[] = [];
const file = (log: string | null, id: string, changes: Partial<Attempt> = {}) => {
  const attempt = saved(id, { tickUuid: log, ...changes });
  library.push(attempt);
  if (log) {
    phone.clips.set(log, [...(phone.clips.get(log) ?? []), attempt]);
  }
};
const archive = (list?: (query: AttemptQuery) => Promise<Attempt[]>) =>
  ({
    owner: 'alex',
    // As the library itself: one climb, newest first, a page at a time.
    list:
      list ??
      (async ({ climbUuid, limit = 50, offset = 0 }: AttemptQuery) =>
        library
          .filter((attempt) => attempt.climbUuid === climbUuid)
          .sort((left, right) => right.recordedAt - left.recordedAt)
          .slice(offset, offset + limit)),
  }) as unknown as Archive;

function tap(tapped: string, logs: string[], own: ClimbVideo[], from: Archive | null = archive()) {
  const byLog = new Map<string, ClimbVideo[]>();
  own.forEach((row) => row.logUuid && byLog.set(row.logUuid, [...(byLog.get(row.logUuid) ?? []), row]));
  const videos = ownVideosNow([tapped], { rows: byLog.get(tapped) ?? [], isAnswered: true, audience: null });
  if (!videos) {
    throw new Error('No picture to tap');
  }
  const source = { byLog, own, isAnswered: true };
  return climbVideos({ archive: from, climb, logs, source, tapped, videos, seeAttempts: () => () => {} });
}

beforeEach(() => {
  startOver();
  library = [];
});

describe('the videos of the climb in the drawer', () => {
  it('has every log in the order of the drawer, then what is on no log there, and ends', async () => {
    file('new', 'new-try');
    file('old', 'old-try');
    file(null, 'loose-old', { recordedAt: 1, angle: 25, isMirror: true });
    file('not-listed', 'loose-new', { recordedAt: 2 });
    file(null, 'another climb', { climbUuid: 'climb-2' });
    const list = tap(
      'mid',
      ['new', 'mid', 'old'],
      [myRow({ id: 'mid-post', logUuid: 'mid' }), myRow({ id: 'loose-post', logUuid: null })],
    );
    const onLogs = ['attempt-new-try', 'mid-post', 'attempt-old-try', 'loose-post'];
    expect([keys(list), list.start, list.now().rest]).toEqual([onLogs, 1, 'coming']);
    await soon();
    expect(keys(list)).toEqual([...onLogs, 'attempt-loose-new', 'attempt-loose-old']);
    expect(list.now()).toMatchObject({ rest: 'all', canLoad: false });
  });

  it('reads all of a long project', async () => {
    file('log', 'first');
    for (let count = 0; count < 230; count += 1) {
      file(null, `loose-${count}`, { recordedAt: 1_000 - count });
    }
    const list = tap('log', ['log'], []);
    await soon();
    expect(keys(list)).toHaveLength(231);
    expect(new Set(keys(list)).size).toBe(231);
  });

  it('never has a posted video twice: once as itself, and once as its attempt', async () => {
    file('log', 'filed', { postId: 'post' });
    file(null, 'loose', { postId: 'loose-post' });
    const list = tap(
      'log',
      ['log'],
      [myRow({ id: 'post', logUuid: 'log' }), myRow({ id: 'loose-post', logUuid: null })],
    );
    await soon();
    expect(keys(list)).toEqual(['post', 'loose-post']);
  });

  it('knows a video that went up again by its new id, which the attempt may not have yet', async () => {
    file(null, 'loose', { postId: 'first-id' });
    postFates.sentAgain('alex', new Map([['first-id', 'second-id']]));
    file('log', 'try');
    const list = tap('log', ['log'], [myRow({ id: 'second-id', logUuid: null })]);
    await soon();
    expect(keys(list)).toEqual(['attempt-try', 'second-id']);
  });

  it('starts at a log that is not in the logbook yet', () => {
    file('fresh', 'try');
    file('old', 'old-try');
    const list = tap('fresh', ['old'], []);
    expect([keys(list), list.start]).toEqual([['attempt-try', 'attempt-old-try'], 0]);
  });

  it('keeps All your videos for an attempt that is on no page, until all of them are', async () => {
    file('log', 'elsewhere', { postId: 'unknown' });
    const rows = [myRow({ id: 'post', logUuid: 'log' })];
    const leads = (list: ReturnType<typeof tap>) => list.now().pages.map(({ seeAttempts }) => seeAttempts !== null);
    const list = tap('log', ['log'], rows);
    expect([keys(list), leads(list)]).toEqual([['post'], [true]]);
    await soon();
    expect([keys(list), leads(list)]).toEqual([
      ['post', 'attempt-elsewhere'],
      [false, true],
    ]);
    const unread = tap(
      'log',
      ['log'],
      rows,
      archive(async () => Promise.reject(new Error('Busy'))),
    );
    await soon();
    expect([keys(unread), leads(unread), unread.now().rest]).toEqual([['post'], [true], 'all']);
  });

  it('has the posted ones alone while the saved attempts are not open', () => {
    const list = tap('log', ['log'], [myRow({ id: 'post', logUuid: 'log' })], null);
    expect([list.owner, keys(list), list.now().rest]).toEqual([null, ['post'], 'all']);
  });
});

describe('a tap before the server has said what is posted on the climb', () => {
  afterEach(() => vi.useRealTimers());
  const said = (...own: ClimbVideo[]) => {
    const byLog = new Map<string, ClimbVideo[]>();
    own.forEach((row) => row.logUuid && byLog.set(row.logUuid, [...(byLog.get(row.logUuid) ?? []), row]));
    return { byLog, own, isAnswered: true, isComing: false };
  };
  const early = () => {
    const videos = ownVideosNow(['log'], { rows: [], isAnswered: false, audience: null });
    if (!videos) {
      throw new Error('No picture to tap');
    }
    const source = { byLog: new Map(), own: [], isAnswered: false, isComing: true };
    const logs = ['new', 'log', 'old'];
    return climbVideos({ archive: archive(), climb, logs, source, tapped: 'log', videos, seeAttempts: () => () => {} });
  };

  it('puts what is posted at the end, whatever log it is on, with a spinner until then', async () => {
    file('log', 'try');
    file(null, 'loose');
    file('old', 'filed', { postId: 'old-post' });
    const list = early();
    await soon();
    const before = keys(list);
    expect([before[list.start], list.now().rest]).toEqual(['attempt-try', 'coming']);
    const isStillComing = { byLog: new Map(), own: [], isAnswered: false, isComing: true };
    list.hear(isStillComing);
    expect(keys(list)).toEqual(before);
    const answer = said(
      myRow({ id: 'new-post', logUuid: 'new' }),
      myRow({ id: 'old-post', logUuid: 'old' }),
      myRow({ id: 'no-log', logUuid: null }),
    );
    list.hear(answer);
    // Nothing they have seen moves. The post of an attempt that is there already is the same video.
    expect(keys(list)).toEqual([...before, 'new-post', 'no-log']);
    expect(list.now().rest).toBe('all');
    // Only the first answer. A later one is for the next visit.
    list.hear(said(myRow({ id: 'later', logUuid: 'new' })));
    expect(keys(list)).toHaveLength(before.length + 2);
  });

  it('has the post and not the attempt behind it, for one that is on no page yet', async () => {
    file('log', 'try');
    file(null, 'loose', { postId: 'loose-post' });
    const list = early();
    await soon();
    expect(keys(list)).toEqual(['attempt-try']);
    list.hear(said(myRow({ id: 'loose-post', logUuid: null })));
    expect(keys(list)).toEqual(['attempt-try', 'loose-post']);
  });

  it('stops its spinner after ten seconds, and still adds what comes later', async () => {
    vi.useFakeTimers();
    file('log', 'try');
    file(null, 'loose', { postId: 'somewhere' });
    const list = early();
    await vi.advanceTimersByTimeAsync(9_900);
    expect([keys(list), list.now().rest]).toEqual([['attempt-try'], 'coming']);
    await vi.advanceTimersByTimeAsync(200);
    expect([keys(list), list.now().rest]).toEqual([['attempt-try', 'attempt-loose'], 'all']);
    list.hear(said(myRow({ id: 'new-post', logUuid: 'new' })));
    expect(keys(list)).toEqual(['attempt-try', 'attempt-loose', 'new-post']);
  });
});
