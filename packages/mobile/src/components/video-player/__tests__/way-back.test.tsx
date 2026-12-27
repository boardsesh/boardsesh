// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';
import { closed, fileOf, has as hasAttempt, openPlayer, starts, startLibrary } from './attempt-harness';
import { app } from './fake-app';
import { list } from './fake-list';
import { alive, press, settled } from './watching';

import { row } from '../../../lib/climb-videos/__tests__/fixture';
import { NO_PAGES, withFeedPage } from '../../../lib/climb-videos/feed-pages';
import { goneVideos } from '../../../lib/climb-videos/gone-videos';
import { shownRow } from '../../../lib/climb-videos/shown-video';
import type { ClimbVideoFeed } from '../../../lib/video-post/climb-video-requests';
import { becomes, newest, players, reports } from '../../video-compare/__tests__/fake-video';
import { openAgain, openVideo, type VideoToWatch } from '../open-video';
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
async function goesAndComesBack({ isClimbGone = false } = {}) {
  const again = watchAgain(app.visit as PlayerVisit, { isClimbGone });
  if (!again) {
    throw new Error('Nothing to come back to');
  }
  cleanup();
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
    press('Half speed');
    reports(stream('video-3'), 7);
    await goesAndComesBack();
    expect([inFront(), list.count()]).toEqual([['page 2'], 5]);
    await plays('video-3');
    expect(newest(stream('video-3'))).toMatchObject({ playing: false, currentTime: 7, muted: false });
    press('Play');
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

  it('counts one more once they press Play', async () => {
    await open({ video: videos[0], climb, board });
    await plays('video-1');
    runs('video-1', 5);
    await goesAndComesBack();
    await plays('video-1');
    press('Play');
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

  it('has nothing to give once the player is gone', async () => {
    await open({ video: videos[0], climb, board });
    cleanup();
    expect(watchAgain(app.visit as PlayerVisit, { isClimbGone: false })).toBeNull();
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
