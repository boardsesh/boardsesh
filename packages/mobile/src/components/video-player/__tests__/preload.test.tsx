// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from './fake-app';
import { list } from './fake-list';
import { alive, mostWhile, pickSpeed, press, settled, startOver } from './watching';

import { post, row } from '../../../lib/climb-videos/__tests__/fixture';
import { goneVideos } from '../../../lib/climb-videos/gone-videos';
import { shownPost, shownRow, type ShownVideo } from '../../../lib/climb-videos/shown-video';
import { becomes, newest, players, reports } from '../../video-compare/__tests__/fake-video';
import { native } from '../../video-post/__tests__/fake-native';
import { openVideo, type VideoToWatch } from '../open-video';
import { VideoScreen } from '../VideoScreen';

// The next video loads while they watch, and never in the way of the one they watch.

const from = { kind: 'climber', userId: 'kim' } as const;
const some = (count: number) =>
  Array.from({ length: count }, (_, index) => shownRow(row({ id: `video-${index + 1}` })));

async function open(shown: readonly ShownVideo[] = some(5), more: Partial<VideoToWatch> = {}) {
  openVideo({ video: shown[0], list: { videos: shown, from }, ...more });
  // Another way to close each time, or React would leave the pages as they are.
  const page = () => <VideoScreen id={shown[0].id} onClose={() => {}} />;
  const view = render(page());
  await settled();
  const again = async () => {
    view.rerender(page());
    await settled();
  };
  return { ...view, again };
}
const stream = (index: number) => `/video-${index + 1}.m3u8`;
const player = (index: number) => newest(stream(index));
/** The numbers of the videos that have a player, in the order they got it. */
const numbers = () =>
  alive().map(({ source }) => Number(/video-(\d+)/.exec(typeof source === 'string' ? source : source.uri)?.[1]));
const inOrder = () => numbers().sort((one, other) => one - other);
const loads = async (index: number, seconds = 20) => {
  becomes(stream(index), 'readyToPlay', seconds);
  await settled();
  // It says where it is once it got there.
  reports(stream(index), player(index).currentTime);
};
/** It has read up to here. */
const hasRead = async (index: number, seconds: number) => {
  player(index).bufferedPosition = seconds;
  reports(stream(index), player(index).currentTime);
  await settled();
};
const starts = async (index: number) => {
  await loads(index);
  await hasRead(index, 12);
};
/** The network can't keep up with it. */
const runsDry = async (index: number) => {
  act(() => {
    player(index).status = 'loading';
    player(index).emit('statusChange');
  });
  await act(async () => void (await vi.advanceTimersByTimeAsync(400)));
};
const on = (index: number) => within(screen.getByTestId(`page ${index}`));

beforeEach(() => {
  startOver();
  goneVideos.clear();
  list.slides.length = 0;
  list.phone.isSlow = false;
  app.links = async (id) => ({ hlsUrl: `https://videos/${id}.m3u8`, mp4Url: '', posterUrl: '', expiresAt: '' });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the next video', () => {
  it('loads once the one in front has enough, stands still without a sound, and plays at the swipe', async () => {
    await open();
    await loads(0);
    press('Turn sound on');
    await hasRead(0, 7.9);
    expect(numbers()).toEqual([1]);
    await hasRead(0, 8);
    expect(numbers()).toEqual([1, 2]);
    await loads(1);
    expect([player(0).playing, player(0).muted]).toEqual([true, false]);
    expect([player(1).playing, player(1).muted, player(1).audioMixingMode]).toEqual([false, true, 'mixWithOthers']);
    await list.dragsTo(1);
    expect([player(1).playing, player(1).muted, player(0).playing]).toEqual([true, false, false]);
    expect([players.length, app.linksAsked, app.batches.length]).toEqual([2, 0, 1]);
  });

  it('also loads after a video so short that it is read to its end', async () => {
    await open();
    await loads(0, 5);
    await hasRead(0, 4);
    expect(numbers()).toEqual([1]);
    await hasRead(0, 4.8);
    expect(numbers()).toEqual([1, 2]);
  });

  it('waits while nobody knows how long the one in front is', async () => {
    const [first, ...rest] = some(3);
    await open([{ ...first, seconds: null }, ...rest]);
    await hasRead(0, 0);
    expect(numbers()).toEqual([1]);
  });

  it('counts to the end of the part they kept, and not from the start of the file', async () => {
    const edit = { ...post().edit, trim: { startMs: 5_000, endMs: 15_000 } };
    const mine = post({ id: 'video-1', uri: 'file:///video-1.mp4', status: { kind: 'queued' }, edit });
    app.posts = [mine];
    await open([shownPost(mine), ...some(3).slice(1)]);
    const reads = async (bufferedPosition: number) => {
      newest('video-1.mp4').bufferedPosition = bufferedPosition;
      reports('video-1.mp4', 10);
      await settled();
    };
    becomes('video-1.mp4', 'readyToPlay', 20);
    await settled();
    await reads(11);
    expect(numbers()).toEqual([1]);
    await reads(15);
    expect(numbers()).toEqual([1, 2]);
  });

  it('gets the player of the one before, which is given back first, so there are never more than two', async () => {
    const most = await mostWhile(async () => {
      await open();
      for (const index of [0, 1, 2, 3, 4, 3, 2, 1, 0]) {
        await list.dragsTo(index);
        await starts(index);
        if (index < 4) {
          await loads(index + 1);
        }
      }
    });
    expect([most, inOrder()]).toEqual([2, [1, 2]]);
    await list.dragsTo(3);
    await list.dragsTo(4);
    // Nothing comes after the last one, so the one before that stays.
    await starts(4);
    expect(inOrder()).toEqual([4, 5]);
  });

  it('leaves the place and the speed of the one before, for when they swipe back', async () => {
    await open();
    await starts(0);
    pickSpeed('Half speed');
    reports(stream(0), 7);
    await list.dragsTo(1);
    await starts(1);
    expect(numbers()).toEqual([2, 3]);
    await list.dragsTo(0);
    // The one they come back from is the next one now, and keeps its player.
    expect(numbers()).toEqual([2, 1]);
    await starts(0);
    expect([player(0).currentTime, player(0).playbackRate, player(0).playing]).toEqual([7, 0.5, true]);
    expect(numbers()).toEqual([2, 1]);
  });

  it('is given up when the one in front runs dry before it could play, and not tried again', async () => {
    vi.useFakeTimers();
    await open();
    await starts(0);
    expect(numbers()).toEqual([1, 2]);
    await runsDry(0);
    expect(numbers()).toEqual([1]);
    await starts(0);
    expect(numbers()).toEqual([1]);
    await list.dragsTo(1);
    await starts(1);
    expect([player(1).playing, numbers()]).toEqual([true, [2, 3]]);
  });

  it('keeps what it has when the one in front runs dry after that, and reads no further meanwhile', async () => {
    vi.useFakeTimers();
    await open();
    await starts(0);
    await loads(1);
    await runsDry(0);
    expect([numbers(), player(1).readsAhead]).toEqual([
      [1, 2],
      [8, 1],
    ]);
    await starts(0);
    expect(player(1).readsAhead).toEqual([8, 1, 8]);
  });

  it('keeps what it has when they come back from it, too', async () => {
    vi.useFakeTimers();
    await open();
    await starts(0);
    await loads(1);
    await list.dragsTo(1);
    await list.dragsTo(0);
    await starts(0);
    await runsDry(0);
    expect([numbers(), player(1).readsAhead.at(-1)]).toEqual([[1, 2], 1]);
  });

  it('stays when it got ready only after they went back from it, and the one in front runs dry', async () => {
    vi.useFakeTimers();
    const most = await mostWhile(async () => {
      await open();
      await list.dragsTo(1);
      await list.dragsTo(0);
      await loads(1);
      await starts(0);
      await runsDry(0);
    });
    expect([most, numbers(), player(1).readsAhead.at(-1), players.length]).toEqual([2, [1, 2], 1, 2]);
  });

  it('is a clean start for them when it failed only after they went back from it', async () => {
    await open();
    await list.dragsTo(1);
    await list.dragsTo(0);
    becomes(stream(1), 'error');
    await settled();
    await starts(0);
    expect(numbers()).toEqual([1]);
    await list.dragsTo(1);
    expect([on(1).queryByRole('button', { name: 'Try again' }), numbers()]).toEqual([null, [1, 2]]);
  });

  it('is a clean start for them when it did not load', async () => {
    await open();
    await starts(0);
    becomes(stream(1), 'error');
    await settled();
    expect([numbers(), player(0).playing]).toEqual([[1], true]);
    await list.dragsTo(1);
    expect(on(1).queryByRole('button', { name: 'Try again' })).toBeNull();
    await starts(1);
    expect([players.length, player(1).playing]).toEqual([4, true]);
  });

  it('is a clean start as well when it is a file on this phone', async () => {
    const mine = [1, 2].map((number) =>
      post({ id: `video-${number}`, uri: `file:///video-${number}.mp4`, status: { kind: 'queued' } }),
    );
    app.posts = mine;
    await open(mine.map((each) => shownPost(each)));
    const file = (number: number) => `/video-${number}.mp4`;
    becomes(file(1), 'readyToPlay', 20);
    await settled();
    newest(file(1)).bufferedPosition = 20;
    reports(file(1), 0);
    await settled();
    becomes(file(2), 'error');
    await settled();
    expect(numbers()).toEqual([1]);
    await list.dragsTo(1);
    expect([on(1).queryByRole('button', { name: 'Try again' }), numbers()]).toEqual([null, [1, 2]]);
  });

  it('that they reported stays away, and the one before keeps its player', async () => {
    goneVideos.hide(['video-3']);
    await open();
    await starts(0);
    await list.dragsTo(1);
    await starts(1);
    expect(numbers()).toEqual([1, 2]);
  });

  it('that goes away while it loads asks for nothing on the page before, which has let go of its player', async () => {
    await open();
    await list.dragsTo(1);
    await starts(1);
    expect(numbers()).toEqual([2, 3]);
    const asked = app.batches.length + app.linksAsked;
    await act(async () => goneVideos.hide(['video-3']));
    await settled();
    expect([numbers(), app.batches.length + app.linksAsked]).toEqual([[2], asked]);
  });

  it('that is gone says so when they get there, and not before', async () => {
    const links = app.links;
    const errors = [{ message: 'no', extensions: { code: 'CLIMB_VIDEO_UNAVAILABLE' } }];
    app.links = async (id) => {
      if (id === 'video-2') {
        throw Object.assign(new Error('no'), { response: { status: 200, errors } });
      }
      return links(id);
    };
    await open();
    await starts(0);
    expect([numbers(), native.said]).toEqual([[1], []]);
    await list.dragsTo(1);
    expect(native.said.at(-1)).toBe('This video isn’t available any more.');
    expect([app.batches.length, app.linksAsked]).toEqual([1, 2]);
  });

  it('goes with the one in front when something covers them, and waits for it again after that', async () => {
    const { again } = await open();
    await starts(0);
    await loads(1);
    app.focused = false;
    await again();
    expect(alive()).toEqual([]);
    app.focused = true;
    await again();
    expect(numbers()).toEqual([1]);
    await starts(0);
    expect(numbers()).toEqual([1, 2]);
  });

  it('that they came back from before it had a player waits for the one in front', async () => {
    let answer = () => {};
    const isHere = new Promise<void>((resolve) => (answer = resolve));
    const links = app.links;
    app.links = (id) => (id === 'video-3' ? isHere.then(() => links(id)) : links(id));
    app.batch = async () => [];
    await open();
    await list.dragsTo(1);
    await list.dragsTo(2);
    await list.dragsTo(1);
    answer();
    await settled();
    expect(numbers()).toEqual([2]);
    await starts(1);
    expect(numbers()).toEqual([2, 3]);
  });

  it('is not in the watch history until they get there', async () => {
    const { unmount } = await open();
    await starts(0);
    reports(stream(0), 1, 2, 3);
    await loads(1);
    // Android reports from a player that stands still, too.
    reports(stream(1), 0, 0.05, 1, 2);
    unmount();
    await settled();
    expect(app.watched.map(({ look }) => look.id)).toEqual(['video-1']);
  });

  it('streams one of their own when they are back on it, once its file was of no use and it is live', async () => {
    const mine = post({ id: 'video-1', uri: 'file:///video-1.mp4', status: { kind: 'queued' } });
    app.posts = [mine];
    const { again } = await open([shownPost(mine), ...some(3).slice(1)]);
    becomes('video-1.mp4', 'error');
    await settled();
    app.posts = [{ ...mine, status: { kind: 'live' } }];
    await again();
    expect(newest(stream(0)).released).toBe(false);
    await list.dragsTo(1);
    await starts(1);
    expect(numbers()).toEqual([2, 3]);
    const made = players.length;
    await list.dragsTo(0);
    expect(players.slice(made).map(({ source }) => (typeof source === 'string' ? source : source.uri))).toEqual([
      'https://videos/video-1.m3u8',
    ]);
  });

  it('is one of their own from the file on this phone, without a limit or a request', async () => {
    const mine = post({ id: 'video-2', uri: 'file:///video-2.mp4', status: { kind: 'queued' } });
    app.posts = [mine];
    app.isMetered = true;
    await open([some(1)[0], shownPost(mine), some(3)[2]]);
    await starts(0);
    const file = newest('video-2.mp4');
    expect([file.readsAhead, file.maxResolution, app.batches]).toEqual([[], undefined, [['video-1', 'video-3']]]);
  });
});

describe('links', () => {
  it('come ten at a time, so eleven videos are two requests', async () => {
    await open(some(25));
    for (let index = 0; index < 11; index += 1) {
      await list.dragsTo(index);
      await starts(index);
    }
    expect(app.batches.map((ids) => [ids.length, ids[0]])).toEqual([
      [10, 'video-1'],
      [10, 'video-11'],
    ]);
  });

  it('are not asked for along with others for what is hidden, not live, or in the queue of this phone', async () => {
    const queued = post({ id: 'video-4', status: { kind: 'live' } });
    app.posts = [queued];
    goneVideos.hide(['video-2']);
    const [first, second, , , last] = some(5);
    const elsewhere = shownRow(row({ id: 'video-3', state: 'PROCESSING', isMine: true }));
    await open([first, second, elsewhere, shownPost(queued, row({ id: 'video-4' })), last]);
    expect(app.batches).toEqual([['video-1', 'video-5']]);
  });

  it('come one at a time from a server that can not do more', async () => {
    app.batch = async () => {
      const errors = [{ message: 'no', extensions: { code: 'GRAPHQL_VALIDATION_FAILED' } }];
      throw Object.assign(new Error('no'), { response: { status: 200, errors } });
    };
    await open();
    await starts(0);
    await loads(1);
    await list.dragsTo(1);
    expect([player(1).playing, app.batches.length, app.linksAsked]).toEqual([true, 1, 2]);
  });

  it('for an admin come the way the report says, and only for the videos on the screen', async () => {
    const askForLinks = vi.fn(async (id: string) => ({
      hlsUrl: `https://videos/${id}.m3u8`,
      mp4Url: '',
      posterUrl: '',
      expiresAt: '',
    }));
    await open(some(5), { review: { askForLinks } });
    await starts(0);
    expect([askForLinks.mock.calls, app.batches, app.linksAsked]).toEqual([[['video-1'], ['video-2']], [], 0]);
  });
});

describe('on mobile data', () => {
  it('reads one piece of the next video and three of this one, no larger than 720p', async () => {
    app.isMetered = true;
    await open();
    await starts(0);
    await loads(1);
    const small = { width: 1280, height: 1280 };
    expect([player(0), player(1)].map(({ readsAhead, maxResolution }) => [readsAhead, maxResolution])).toEqual([
      [[12], small],
      [[4], small],
    ]);
    await list.dragsTo(1);
    expect([player(1).readsAhead, player(0).readsAhead]).toEqual([
      [4, 12],
      [12, 4],
    ]);
  });

  it('that is Wi-Fi by the swipe reads on freely, with the picture it has', async () => {
    app.isMetered = true;
    const { again } = await open();
    await starts(0);
    await loads(1);
    app.isMetered = false;
    await again();
    await list.dragsTo(1);
    expect([player(1).readsAhead, player(1).maxResolution]).toEqual([[4, 8, undefined], { width: 1280, height: 1280 }]);
  });

  it('is not Wi-Fi, where the video in front has no limits at all', async () => {
    await open();
    await starts(0);
    expect([player(0).readsAhead, player(0).maxResolution]).toEqual([[], undefined]);
    expect([player(1).readsAhead, player(1).maxResolution]).toEqual([[8], undefined]);
  });
});

describe('a climber in a hurry', () => {
  it('leaves no players, requests, timers or listeners behind', async () => {
    vi.useFakeTimers();
    const { unmount } = await open(some(30));
    await starts(0);
    const most = await mostWhile(async () => {
      for (let index = 1; index < 9; index += 1) {
        await list.dragsTo(index);
      }
    });
    expect([most, numbers()]).toEqual([2, [8, 9]]);
    expect([app.batches.length, app.linksAsked]).toEqual([1, 0]);
    await starts(8);
    await loads(9);
    unmount();
    await settled();
    expect([alive(), players.filter(({ heard }) => heard)]).toEqual([[], []]);
    expect([vi.getTimerCount(), native.appState.size]).toEqual([0, 0]);
  });

  it('that swipes while the next one is being asked for gets it once', async () => {
    let answer = () => {};
    const isHere = new Promise<void>((resolve) => (answer = resolve));
    const links = app.links;
    app.links = (id) => isHere.then(() => links(id));
    await open();
    await list.dragsTo(1);
    await list.dragsTo(2);
    answer();
    await settled();
    expect([app.batches.length, app.linksAsked, numbers()]).toEqual([1, 0, [3]]);
  });
});
