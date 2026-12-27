// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';
import { app } from './fake-app';
import { finger } from './fake-gestures';
import { list } from './fake-list';
import { alive, mostWhile, pickSpeed, settled, startOver } from './watching';

import { post, row } from '../../../lib/climb-videos/__tests__/fixture';
import { shownPost, shownRow, type ShownVideo } from '../../../lib/climb-videos/shown-video';
import { becomes, newest, players, reports } from '../../video-compare/__tests__/fake-video';
import { native } from '../../video-post/__tests__/fake-native';
import { openVideo, type VideoToWatch } from '../open-video';
import { VideoScreen } from '../VideoScreen';

const NAMES = ['Kim', 'Morgan', 'Robin', 'Sam'];
const videos = NAMES.map((name, index) =>
  shownRow(row({ id: `video-${index + 1}`, climber: { id: name, displayName: name, avatarUrl: null } })),
);
const from = { kind: 'climb', boardName: 'kilter', uuid: 'climb-1', name: 'Floats Your Boat' } as const;
const climb = { uuid: 'climb-1', name: 'Floats Your Boat', difficulty: '6a/V3' } as Climb;
const board = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2', angle: 40 };
const close = vi.fn();

async function open(index = 0, more: Partial<VideoToWatch> = {}, shown: readonly ShownVideo[] = videos) {
  const video = shown[index];
  openVideo({ video, list: { videos: shown, from }, climb, board, ...more });
  // Another way to close each time, or React would leave the pages as they are.
  const page = () => <VideoScreen id={video.id} onClose={() => close()} />;
  const view = render(page());
  await settled();
  return { ...view, again: () => view.rerender(page()) };
}
const stream = (index: number) => `/video-${index + 1}.m3u8`;
const player = (index: number) => newest(stream(index));
/** It says where it is, which is when it goes on. */
const isThere = (index: number) => reports(stream(index), player(index).currentTime);
const starts = async (index: number) => {
  becomes(stream(index), 'readyToPlay', 20);
  await settled();
  isThere(index);
};
/** Of the videos that have a player right now, the ones that run. */
const running = () => alive().flatMap(({ playing, source }) => (playing ? source : []));
const on = (index: number) => within(screen.getByTestId(`page ${index}`));
/** The page a screen reader finds. */
const inFront = () =>
  screen
    .getAllByTestId(/^page \d+$/)
    .filter((page) => page.querySelector(':scope > [aria-hidden]') === null)
    .map((page) => page.dataset.testid);

beforeEach(() => {
  startOver();
  close.mockClear();
  list.slides.length = 0;
  list.phone.isSlow = false;
  app.links = async (id) => ({ hlsUrl: `https://videos/${id}.m3u8`, mp4Url: '', posterUrl: '', expiresAt: '' });
});
afterEach(cleanup);

describe('a swipe', () => {
  it('goes to the next video in the order of the cards, from the one they tapped', async () => {
    await open(1);
    expect(inFront()).toEqual(['page 1']);
    await list.dragsTo(2);
    expect([inFront(), on(2).queryByText('Robin') !== null]).toEqual([['page 2'], true]);
    await list.dragsTo(1);
    expect(inFront()).toEqual(['page 1']);
  });

  it('turns halfway: the one that comes in starts, and the other stands still', async () => {
    await open();
    await starts(0);
    await list.dragsTo(0.4);
    expect([inFront(), player(0).playing, players.length]).toEqual([['page 0'], true, 1]);
    await list.dragsTo(0.6);
    await starts(1);
    expect([inFront(), player(0).playing, player(1).playing]).toEqual([['page 1'], false, true]);
  });

  it('shows the cover until the video is there', async () => {
    await open();
    const covers = () => [0, 1].map((index) => on(index).queryAllByTestId('still').length);
    expect(covers()).toEqual([1, 1]);
    await starts(0);
    fireEvent.scroll(on(0).getByTestId('frames'));
    await list.dragsTo(1);
    expect(covers()).toEqual([0, 1]);
    await starts(1);
    expect(covers()).toEqual([0, 0]);
  });

  it('never has more than two players, and none on a page they have not been to', async () => {
    let most = 0;
    const count = () => {
      most = Math.max(most, alive().length);
    };
    await open();
    await starts(0);
    for (const index of [1, 2, 3, 2, 1, 0]) {
      await list.dragsTo(index);
      count();
      await starts(index);
      count();
    }
    expect([most, alive().length]).toEqual([2, 2]);
    expect(app.linksAsked).toBeLessThanOrEqual(7);
  });

  it('makes room before it makes the next player, also for files on this phone', async () => {
    const own = videos
      .slice(0, 3)
      .map(({ id }) => shownPost(post({ id, uri: `file:///${id}.mp4`, status: { kind: 'queued' } }), undefined));
    app.posts = own.flatMap((video) => video.post ?? []);
    const most = await mostWhile(async () => {
      await open(0, {}, own);
      await list.dragsTo(1);
      await list.dragsTo(2);
    });
    expect([players.length, most]).toEqual([3, 2]);
  });

  it('starts every video at 1×, and going back finds the place and the speed', async () => {
    await open();
    await starts(0);
    pickSpeed('Three-quarter speed');
    reports(stream(0), 7);
    await list.dragsTo(1);
    await starts(1);
    expect(player(1).playbackRate).toBe(1);
    // But a hold plays at the slow speed they picked on the video before.
    finger.holds();
    expect(player(1).playbackRate).toBe(0.75);
    finger.letsGo();
    // Two further, so the first one has no player any more.
    await list.dragsTo(2);
    await list.dragsTo(1);
    await list.dragsTo(0);
    const before = players.length;
    await starts(0);
    expect(players.length).toBe(before);
    expect([player(0).currentTime, player(0).playbackRate, player(0).playing]).toEqual([7, 0.75, true]);
  });

  it('leaves a video paused that was paused', async () => {
    await open();
    await starts(0);
    finger.taps();
    await list.dragsTo(1);
    await starts(1);
    await list.dragsTo(0);
    isThere(0);
    expect(running()).toEqual([]);
    // With what a pause brings.
    await on(0).findByRole('button', { name: 'Forward one frame' });
  });

  it('keeps the sound as they chose it, and only for the video in front', async () => {
    await open();
    await starts(0);
    act(() => on(0).getByRole('button', { name: 'Turn sound on' }).click());
    expect(player(0).muted).toBe(false);
    await list.dragsTo(1);
    await starts(1);
    expect([player(0).muted, player(1).muted]).toEqual([true, false]);
    expect(player(0).audioMixingMode).toBe('mixWithOthers');
  });

  it('never opens the climb or puts anything on a board', async () => {
    await open();
    await starts(0);
    await list.dragsTo(1);
    await starts(1);
    finger.taps();
    await list.dragsTo(4);
    await list.dragsTo(0);
    expect(app.done).toEqual([]);
  });
});

describe('fingers that could mean two things', () => {
  it('has one video at a time that listens, and none on the last page', async () => {
    await open();
    await starts(0);
    await list.dragsTo(1);
    // It is not ready yet, and the one that is has gone.
    expect(finger.listening('tap')).toBe(0);
    await starts(1);
    expect((['tap', 'hold', 'pan'] as const).map(finger.listening)).toEqual([1, 1, 1]);
    await list.dragsTo(4);
    expect(finger.listening('tap')).toBe(0);
  });

  it('takes a finger that went up or down first for a swipe, before it is a hold', async () => {
    await open();
    const swipe = finger.settings('swipe');
    expect([swipe.get('activeOffsetY'), swipe.get('failOffsetX')]).toEqual([
      [-10, 10],
      [-10, 10],
    ]);
    // Next to the list, not instead of it. And the list keeps what it has, or Android stops it between two pages.
    expect(swipe.has('simultaneousWithExternalGesture')).toBe(true);
    expect(finger.settings('scroll').get('disallowInterruption')).toBe(true);
  });

  it('lets go of a line that is still held while the page goes', async () => {
    await open();
    await starts(0);
    act(() => on(0).getByRole('button', { name: 'grab the line' }).click());
    await list.dragsTo(1);
    act(() => on(0).getByRole('button', { name: 'let go of the line', hidden: true }).click());
    expect(player(0).playing).toBe(false);
    await list.dragsTo(0);
    isThere(0);
    expect([player(0).playing, player(0).playbackRate]).toEqual([true, 1]);
  });
});

describe('pulling down', () => {
  it.each([
    ['far enough', 121, 0, true, 1],
    ['with a flick', 40, 901, true, 1],
    ['a little', 119, 899, true, 0],
    ['when the phone takes the touch away', 300, 2000, false, 0],
  ])('on the first video, %s', async (_how, far, fast, isWhole, times) => {
    await open();
    finger.pullsDown(far, fast, isWhole);
    expect(close).toHaveBeenCalledTimes(times);
  });

  it('is not what a finger does that went up first, and flings the page back', async () => {
    await open();
    finger.pullsDown(-200, 1200);
    // Back over where it started, with the page still on its way down.
    finger.goesUpOrDown();
    list.reports(60);
    finger.isUpAgain(30, 1200);
    expect(close).not.toHaveBeenCalled();
  });

  it('on any other video goes back one, and does not close', async () => {
    await open(1);
    finger.pullsDown(300, 2000);
    await list.dragsTo(0.3);
    finger.pullsDown(300, 2000);
    expect(close).not.toHaveBeenCalled();
  });
});

describe('a video in the list that is gone', () => {
  const refuse = () => {
    const errors = [{ message: 'no', extensions: { code: 'CLIMB_VIDEO_UNAVAILABLE' } }];
    throw Object.assign(new Error('no'), { response: { status: 200, errors } });
  };

  it('says so, and the next one is a swipe away', async () => {
    const links = app.links;
    app.links = async (id) => (id === 'video-2' ? refuse() : links(id));
    await open();
    await starts(0);
    expect(native.said).toEqual([]);
    await list.dragsTo(1);
    expect(on(1).queryByText('This video isn’t available any more.')).not.toBeNull();
    expect(native.said.at(-1)).toBe('This video isn’t available any more.');
    await list.dragsTo(2);
    await starts(2);
    expect(player(2).playing).toBe(true);
  });

  it('says nothing while they are on another page, and all of it once they are back', async () => {
    const links = app.links;
    let answer = () => {};
    const isBack = new Promise<void>((resolve) => (answer = resolve));
    app.links = async (id) => (id === 'video-1' ? isBack.then(refuse) : links(id));
    await open();
    await list.dragsTo(1);
    native.said.length = 0;
    answer();
    await settled();
    expect([on(0).queryByText('This video isn’t available any more.') !== null, native.said]).toEqual([true, []]);
    await list.dragsTo(0);
    expect(native.said.slice(0, 2)).toEqual([
      'Video 1 of 4, Video by Kim, Floats Your Boat, V3 · 40°',
      'This video isn’t available any more.',
    ]);
  });

  it('keeps its page when the list comes in without it', async () => {
    const { again } = await open();
    await list.dragsTo(1);
    app.climbList.items = [videos[0], videos[2], videos[3]].map((video) => ({ kind: 'video', key: video.id, video }));
    again();
    expect([list.count(), on(1).queryByText('Morgan') !== null]).toEqual([5, true]);
  });
});

it('says who can watch their own only on the page in front of them', async () => {
  app.audiences.set('video-2', 'Only you');
  await open();
  expect(on(1).queryByText('Only you')).toBeNull();
  await list.dragsTo(1);
  expect(on(1).getByText('Only you')).toBeTruthy();
  await list.dragsTo(2);
  expect(on(1).queryByText('Only you')).toBeNull();
});

describe('without a finger', () => {
  it('hears who can watch their own, with the rest about the video it turned to', async () => {
    app.audiences.set('video-2', 'Only you');
    await open();
    await list.dragsTo(1);
    expect(native.said.filter((said) => said.includes('Only you'))).toHaveLength(1);
    await list.dragsTo(2);
    expect(native.said.at(-1)).not.toContain('Only you');
  });

  it('has a next and a previous video by name, and goes there without a slide', async () => {
    await open();
    expect(screen.queryByRole('button', { name: 'Previous video: watch-stage' })).toBeNull();
    act(() => on(0).getByRole('button', { name: 'Next video: watch-stage' }).click());
    await settled();
    expect([inFront(), list.slides.includes(true)]).toEqual([['page 1'], false]);
    act(() => on(1).getByRole('button', { name: 'Previous video: watch-stage' }).click());
    await settled();
    expect(inFront()).toEqual(['page 0']);
  });

  it('hears which video it is on every page but the first, which is read by itself', async () => {
    await open();
    expect(native.said).toEqual([]);
    await list.dragsTo(1);
    expect(native.said).toEqual(['Video 2 of 4, Video by Morgan, Floats Your Boat, V3 · 40°']);
  });

  it('does not hear a number that may still change', async () => {
    app.climbList.isKnown = false;
    await open();
    await list.dragsTo(1);
    expect(native.said[0]).toMatch(/^Video 2, /);
  });
});

describe('the page', () => {
  it('stays the same one when the phone turns', async () => {
    const { again } = await open(2);
    native.window = { width: 800, height: 400 };
    again();
    expect([inFront(), screen.getByTestId('pages').dataset.offset]).toEqual([['page 2'], '800']);
  });

  it('is not turned by what the list reports before it is there', async () => {
    const { again } = await open(2);
    native.window = { width: 800, height: 400 };
    list.phone.isSlow = true;
    again();
    list.reports(1200);
    expect(inFront()).toEqual(['page 2']);
    list.reports(800);
    await list.dragsTo(3);
    expect(inFront()).toEqual(['page 3']);
  });

  it('does not move while something else has it', async () => {
    const { again } = await open();
    app.isGetting = true;
    again();
    await list.dragsTo(1);
    finger.pullsDown(300);
    expect([inFront(), close.mock.calls.length]).toEqual([['page 0'], 0]);
    app.isGetting = false;
    again();
    await list.dragsTo(1);
    expect(inFront()).toEqual(['page 1']);
  });
});

describe('one video on its own', () => {
  it('has nothing after it', async () => {
    await open(0, { list: undefined });
    expect([list.count(), screen.queryByRole('button', { name: 'Next video: watch-stage' })]).toEqual([1, null]);
    finger.pullsDown(200);
    expect(close).toHaveBeenCalledOnce();
  });
});
