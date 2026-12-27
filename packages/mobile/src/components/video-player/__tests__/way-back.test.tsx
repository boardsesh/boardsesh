// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';
import { keys, serverSays, startOver as startLogs } from '../../climb-videos/__tests__/own-library';
import {
  archive,
  closed,
  fileOf,
  has as hasAttempt,
  openOwn,
  openPlayer,
  starts,
  startLibrary,
} from './attempt-harness';
import { app } from './fake-app';
import { finger } from './fake-gestures';
import { list } from './fake-list';
import { alive, pickSpeed, press, settled } from './watching';

import { row } from '../../../lib/climb-videos/__tests__/fixture';
import { NO_PAGES, withFeedPage } from '../../../lib/climb-videos/feed-pages';
import { captureAuthCredentialGeneration } from '../../../lib/auth-store';
import { keepWayBack, takeWayBack } from '../../../lib/climb-videos/way-back';
import { goneVideos } from '../../../lib/climb-videos/gone-videos';
import { shownRow } from '../../../lib/climb-videos/shown-video';
import type { ClimbVideoFeed } from '../../../lib/video-post/climb-video-requests';
import { becomes, newest, players, reports } from '../../video-compare/__tests__/fake-video';
import { climbVideos } from '../../climb-videos/climb-video-list';
import { logbookVideos } from '../../climb-videos/logbook-video-list';
import type { InstagramSource } from '../../video-editor/instagram-source';
import type { LogbookGroupUnit } from '../../you/logbook-list-rows';
import { openAgain, openOwnVideos, openVideo, type VideoToWatch } from '../open-video';
import type { OwnVideoList } from '../own-videos';
import { watchAgain, type PlayerVisit } from '../player-visit';
import { VideoScreen } from '../VideoScreen';

// They go to the climb of a video, and back. What decides whether they come back is in
// `use-way-back-to-video.test.tsx`; this is about where they are then.

const NAMES = ['Kim', 'Morgan', 'Robin', 'Sam'];
const videos = NAMES.map((name, index) =>
  shownRow(row({ id: `video-${index + 1}`, climber: { id: name, displayName: name, avatarUrl: null } })),
);
const climb = { uuid: 'climb-1', name: 'Floats Your Boat', difficulty: '6a/V3' } as Climb;
const board = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2', angle: 40 };
const from = { kind: 'climb', boardName: 'kilter', uuid: 'climb-1', name: 'Floats Your Boat' } as const;
const stream = (id: string) => `/${id}.m3u8`;

async function shows(id: string) {
  render(<VideoScreen id={id} onClose={() => closed()} />);
  await settled();
}
async function open(toWatch: VideoToWatch) {
  openVideo(toWatch);
  await shows(toWatch.video.id);
}
async function plays(id: string) {
  becomes(stream(id), 'readyToPlay', 20);
  await settled();
  reports(stream(id), newest(stream(id)).currentTime);
}
/** Reports of this many seconds, one every 50 ms as in the app. */
const runs = (id: string, seconds: number) => {
  const { currentTime } = newest(stream(id));
  reports(stream(id), ...Array.from({ length: seconds * 20 + 1 }, (_, step) => currentTime + step * 0.05));
};
/** As a tap on the climb and closing its drawer do. */
async function goesAndComesBack({ isClimbGone = false, meanwhile = () => {} } = {}) {
  const again = watchAgain(app.visit as PlayerVisit, { isClimbGone });
  if (!again) {
    throw new Error('Nothing to come back to');
  }
  cleanup();
  meanwhile();
  await settled();
  expect(alive()).toEqual([]);
  app.pushed = [];
  act(() => openAgain(again));
  const [{ params }] = app.pushed as { params: { id: string } }[];
  await shows(params.id);
  await settled();
  return again;
}
const inFront = () =>
  screen
    .getAllByTestId(/^page \d+$/)
    .filter((page) => page.querySelector(':scope > [aria-hidden]') === null)
    .map((page) => page.dataset.testid);

beforeEach(() => {
  startLibrary();
  startLogs();
  goneVideos.clear();
  app.links = async (id) => ({ hlsUrl: `https://videos/${id}.m3u8`, mp4Url: '', posterUrl: '', expiresAt: '' });
});
afterEach(cleanup);

describe('back from the climb of a video', () => {
  it('is the same page of the same list, at the same second and speed, standing still with its sound on', async () => {
    await open({ video: videos[0], list: { videos, from }, climb, board });
    await list.dragsTo(2);
    await plays('video-3');
    press('Turn sound on');
    pickSpeed('Half speed');
    reports(stream('video-3'), 7);
    await goesAndComesBack();
    expect([inFront(), list.count()]).toEqual([['page 2'], 5]);
    await plays('video-3');
    expect(newest(stream('video-3'))).toMatchObject({ playing: false, currentTime: 7, muted: false });
    act(() => finger.taps());
    expect(newest(stream('video-3'))).toMatchObject({ playing: true, playbackRate: 0.5 });
    // Swiping goes on as before, and the next one plays.
    await list.dragsTo(3);
    await plays('video-4');
    expect(newest(stream('video-4')).playing).toBe(true);
    expect(alive().length).toBeLessThanOrEqual(2);
  });

  it('knows where the videos before it were', async () => {
    await open({ video: videos[0], list: { videos, from }, climb, board });
    await plays('video-1');
    reports(stream('video-1'), 9);
    await list.dragsTo(1);
    await plays('video-2');
    await goesAndComesBack();
    await list.dragsTo(0);
    await plays('video-1');
    expect(newest(stream('video-1')).currentTime).toBe(9);
  });

  it('is a video without a list too, without its comments up again', async () => {
    const more = { commentsAt: { commentUuid: 'comment-1' } as VideoToWatch['commentsAt'], climb, board };
    await open({ video: videos[0], ...more });
    await plays('video-1');
    reports(stream('video-1'), 3);
    expect(await goesAndComesBack()).toMatchObject({ commentsAt: undefined, whyFirst: undefined });
    await plays('video-1');
    expect(newest(stream('video-1'))).toMatchObject({ playing: false, currentTime: 3 });
  });

  it('counts nothing as watched until it plays again', async () => {
    await open({ video: videos[0], climb, board });
    await plays('video-1');
    runs('video-1', 5);
    await goesAndComesBack();
    expect(app.watched).toHaveLength(1);
    await plays('video-1');
    runs('video-1', 5);
    cleanup();
    expect(app.watched).toHaveLength(1);
  });

  it('counts one more once they play it', async () => {
    await open({ video: videos[0], climb, board });
    await plays('video-1');
    runs('video-1', 5);
    await goesAndComesBack();
    await plays('video-1');
    act(() => finger.taps());
    runs('video-1', 5);
    cleanup();
    expect(app.watched).toHaveLength(2);
  });

  it('leaves the drawer out that it was opened from, when that one went on to another climb', async () => {
    const leaveClimb = vi.fn<(push: () => void) => void>();
    const push = vi.fn();
    await open({ video: videos[0], climb, board, leaveClimb });
    expect(watchAgain(app.visit as PlayerVisit, { isClimbGone: false })?.leaveClimb).toBe(leaveClimb);
    watchAgain(app.visit as PlayerVisit, { isClimbGone: true })?.leaveClimb?.(push);
    expect([leaveClimb.mock.calls.length, push.mock.calls.length]).toEqual([0, 1]);
  });

  it('is a video straight from Post too, without the file that was given back when the player closed', async () => {
    const original = { release: vi.fn() } as unknown as InstagramSource;
    openVideo({ video: videos[0], climb, board, justPosted: { original } }, { replaces: true });
    expect([app.replaced.length, app.pushed.length]).toEqual([1, 0]);
    await shows('video-1');
    await plays('video-1');
    reports(stream('video-1'), 4);
    expect(await goesAndComesBack()).toMatchObject({ justPosted: { original: null } });
    await plays('video-1');
    expect(newest(stream('video-1'))).toMatchObject({ playing: false, currentTime: 4 });
    cleanup();
    expect(original.release).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a video they tapped', () => openVideo({ video: videos[0] })],
    ['a video in place of Post', () => openVideo({ video: videos[0] }, { replaces: true })],
    ['their own videos', () => openOwnVideos({ own: {} as OwnVideoList })],
  ])('ends an earlier way back with %s', (_what, goesTo) => {
    const token = keepWayBack(captureAuthCredentialGeneration(), () => {}) ?? '';
    goesTo();
    expect(takeWayBack(token)).toBeNull();
  });

  it('has nothing to give once the player is gone', async () => {
    await open({ video: videos[0], climb, board });
    cleanup();
    expect(watchAgain(app.visit as PlayerVisit, { isClimbGone: false })).toBeNull();
  });
});

describe('the slow speed they picked', () => {
  it('is still what a hold plays at, on any video', async () => {
    await open({ video: videos[0], list: { videos, from }, climb, board });
    await plays('video-1');
    pickSpeed('Quarter speed');
    await goesAndComesBack();
    await list.dragsTo(1);
    await plays('video-2');
    act(() => finger.holds());
    expect(newest(stream('video-2')).playbackRate).toBe(0.25);
  });
});

describe('back in the videos of a climber', () => {
  it('has every page it had by then, also while the server is asked again, and goes on from there', async () => {
    const rows = (count: number) => Array.from({ length: count }, (_, index) => row({ id: `video-${index + 1}` }));
    const asked = () => app.done.filter((what) => what.startsWith('more of kim')).length;
    app.climberList = { ...app.climberList, rows: rows(10), hasMore: true };
    // The shelf that they tapped had five of them.
    const shelf = { videos: rows(5).map(shownRow), from: { kind: 'climber', userId: 'kim' } as const };
    await open({ video: shelf.videos[0], list: shelf });
    await list.dragsTo(6);
    expect([list.count(), asked()]).toEqual([11, 0]);
    app.climberList = { ...app.climberList, rows: [], isKnown: false, hasMore: false };
    await goesAndComesBack();
    expect([inFront(), list.count()]).toEqual([['page 6'], 11]);
    // The answer is there, and they went and came back once more.
    app.climberList = { ...app.climberList, rows: rows(10), isKnown: true, hasMore: true };
    await goesAndComesBack();
    expect([inFront(), list.count(), asked()]).toEqual([['page 6'], 11, 0]);
    await list.dragsTo(8);
    expect(asked()).toBe(1);
  });
});

describe('back in the feed', () => {
  const names = (first: number) => Array.from({ length: 5 }, (_, index) => `video-${first + index}`);
  const page = (ids: readonly string[]): ClimbVideoFeed => ({
    items: ids.map((id) => ({ reason: 'TRIED', video: row({ id }) })),
    endCursor: `after ${ids.at(-1)}`,
    hasMore: true,
    openForHome: true,
  });

  it('has every page it had by then, says why, and goes on where it was', async () => {
    app.feed = async (after) => page(names(after === 'after video-5' ? 6 : 11));
    const { videos: first, ...feed } = withFeedPage(NO_PAGES, page(names(1)), goneVideos.get());
    await open({ video: first[0], list: { videos: first, from: { kind: 'feed', feed: { ...feed, board } } } });
    await list.dragsTo(3);
    await list.dragsTo(6);
    expect([app.feedAsked, list.count()]).toEqual([['after video-5'], 11]);
    await goesAndComesBack();
    expect([inFront(), list.count(), app.feedAsked.length]).toEqual([['page 6'], 11, 1]);
    expect(screen.getAllByText('You tried this').length).toBeGreaterThan(0);
    await list.dragsTo(8);
    expect([app.feedAsked, list.count()]).toEqual([['after video-5', 'after video-10'], 16]);
  });
});

describe('back in their own logbook', () => {
  const entry = (uuid: string) => ({ uuid }) as unknown as LogbookGroupUnit;
  const logs = (first: number, count: number) =>
    Array.from({ length: count }, (_, index) => {
      serverSays(`log-${first + index}`, `video-${first + index}`);
      return entry(`log-${first + index}`);
    });

  it('has the logs that came in, stays on the same video, and goes on with the next page of the logbook', async () => {
    let rows = logs(1, 3);
    const loadMore = vi.fn(async () => {
      rows = [...rows, ...logs(rows.length + 1, 3)];
      return { rows, hasMore: true };
    });
    const [video] = videos;
    const own = logbookVideos({
      owner: null,
      rows,
      hasMore: true,
      loadMore,
      pictures: 'all',
      tapped: rows[0],
      videos: { posted: [video], saved: [], hasUncounted: false } as never,
      seeAttempts: () => null,
    });
    await openOwn(own);
    await list.dragsTo(1);
    await settled();
    expect([loadMore.mock.calls.length, keys(own).length]).toEqual([1, 6]);
    await list.dragsTo(3);
    await plays('video-4');
    reports(stream('video-4'), 6);
    await goesAndComesBack();
    expect([inFront(), list.count(), loadMore.mock.calls.length]).toEqual([['page 3'], 7, 1]);
    await plays('video-4');
    expect(newest(stream('video-4'))).toMatchObject({ playing: false, currentTime: 6 });
    await list.dragsTo(4);
    await settled();
    expect([loadMore.mock.calls.length, list.count()]).toEqual([2, 10]);
  });

  it('has what came in for one climb while they were away', async () => {
    let answer = (_attempts: unknown[]) => {};
    const library = { owner: archive().owner, list: () => new Promise((resolve) => (answer = resolve)) };
    const own = climbVideos({
      archive: library as never,
      climb: { boardName: 'kilter', climbUuid: 'climb-1' },
      logs: ['log-1'],
      source: { byLog: new Map(), own: [], isAnswered: true },
      tapped: 'log-1',
      videos: { posted: [], saved: [hasAttempt('one')], hasUncounted: false } as never,
      seeAttempts: () => null,
    });
    await openOwn(own);
    expect(list.count()).toBe(2);
    const late = hasAttempt('two');
    await goesAndComesBack({ meanwhile: () => answer([late]) });
    expect([inFront(), list.count()]).toEqual([['page 0'], 3]);
  });
});

describe('back on a private attempt', () => {
  it('stands still where it was, and no address names it', async () => {
    await openPlayer([hasAttempt('one'), hasAttempt('two')]);
    await starts('one');
    await list.dragsTo(1);
    await starts('two');
    reports(fileOf('two'), 12);
    await goesAndComesBack();
    expect(JSON.stringify(app.pushed)).not.toContain('two');
    expect(inFront()).toEqual(['page 1']);
    const before = players.length;
    await starts('two');
    expect(players.length).toBeGreaterThan(before);
    expect(newest(fileOf('two'))).toMatchObject({ playing: false, currentTime: 12 });
  });
});
