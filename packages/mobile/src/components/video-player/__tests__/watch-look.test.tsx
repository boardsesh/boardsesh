// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { allowAnalytics, app } from './fake-app';
import { finger } from './fake-gestures';
import { list } from './fake-list';
import { settled, startOver } from './watching';

import { takenDown } from '../../../dev/fixtures/videos';
import { post, row } from '../../../lib/climb-videos/__tests__/fixture';
import { shownPost, shownRow, type ShownVideo } from '../../../lib/climb-videos/shown-video';
import { becomes, newest, reports } from '../../video-compare/__tests__/fake-video';
import { native } from '../../video-post/__tests__/fake-native';
import { openVideo, type VideoToWatch } from '../open-video';
import { VideoScreen } from '../VideoScreen';

// What the watch history hears of a climber in the real player.

const videos = ['Kim', 'Morgan', 'Robin'].map((name, index) =>
  shownRow(row({ id: `video-${index + 1}`, climber: { id: name, displayName: name, avatarUrl: null } })),
);
const from = { kind: 'climb', boardName: 'kilter', uuid: 'climb-1', name: 'Floats Your Boat' } as const;

async function open(shown: readonly ShownVideo[] = videos, more: Partial<VideoToWatch> = {}) {
  openVideo({ video: shown[0], list: { videos: shown, from }, ...more });
  const view = render(<VideoScreen id={shown[0].id} onClose={() => {}} />);
  await settled();
  return view;
}
const stream = (index: number) => `/video-${index + 1}.m3u8`;
const player = (index: number) => newest(stream(index));
/** Runs for this many seconds, with a report every 50 ms as in the app. */
const runs = (index: number, seconds: number, speed = 1) => {
  const { currentTime } = player(index);
  const steps = Math.round((seconds * speed) / 0.05);
  reports(stream(index), ...Array.from({ length: steps + 1 }, (_, step) => currentTime + step * 0.05));
};
const starts = async (index: number) => {
  becomes(stream(index), 'readyToPlay', 20);
  await settled();
};
const goes = (next: 'active' | 'inactive' | 'background') =>
  act(() => {
    native.appIs = next;
    native.appState.forEach((listener) => listener(next));
  });
const looks = () => app.watched.map(({ look }) => look);

beforeEach(() => {
  startOver();
  list.slides.length = 0;
  app.links = async (id) => ({ hlsUrl: `https://videos/${id}.m3u8`, mp4Url: '', posterUrl: '', expiresAt: '' });
});
afterEach(cleanup);

describe('a look', () => {
  it('starts when the video really plays, and ends when they swipe on', async () => {
    await open();
    await starts(0);
    runs(0, 4);
    expect(looks()).toEqual([]);
    app.clock += 60_000;
    await list.dragsTo(1);
    expect(app.watched).toEqual([
      {
        look: {
          id: 'video-1',
          watchedAt: '2026-12-25T18:01:00.000Z',
          furthestMs: 4000,
          watchedMs: 4000,
          replays: 0,
          slowedDown: false,
          openedClimb: false,
          putOnBoard: false,
        },
        account: 1,
      },
    ]);
  });

  it('is none when they swipe past a video that never got to play', async () => {
    await open();
    await list.dragsTo(1);
    await starts(1);
    await list.dragsTo(2);
    expect(looks()).toEqual([]);
  });

  it('ends when they close the player, and there is one for each time they come back', async () => {
    const { unmount } = await open();
    await starts(0);
    runs(0, 2);
    await list.dragsTo(1);
    await starts(1);
    runs(1, 1);
    await list.dragsTo(0);
    runs(0, 3);
    unmount();
    expect(looks().map(({ id, watchedMs, furthestMs }) => [id, watchedMs, furthestMs])).toEqual([
      ['video-1', 2000, 2000],
      ['video-2', 1000, 1000],
      ['video-1', 3000, 5000],
    ]);
  });

  it('ends in the background, sends at once, and is another one after that', async () => {
    const { unmount } = await open();
    await starts(0);
    runs(0, 2);
    // A glance at the notifications is the same look, though the app then asks for their answer again.
    goes('inactive');
    goes('active');
    act(() => allowAnalytics(undefined));
    act(() => allowAnalytics('first'));
    expect(looks()).toEqual([]);
    goes('inactive');
    goes('background');
    expect(looks()).toMatchObject([{ watchedMs: 2000 }]);
    expect(app.flushes).toBe(1);
    goes('active');
    unmount();
    expect(looks()).toHaveLength(1);
  });

  describe('under another screen, such as the drawer of its climb', () => {
    const covers = async (view: Awaited<ReturnType<typeof open>>, isCovered: boolean) => {
      app.focused = !isCovered;
      view.rerender(<VideoScreen id={videos[0].id} onClose={() => {}} />);
      await settled();
    };

    it('waits, counts nothing there, and goes on as the same look once they are back', async () => {
      const view = await open();
      await starts(0);
      runs(0, 2);
      await covers(view, true);
      runs(0, 3);
      expect(looks()).toEqual([]);
      await covers(view, false);
      await starts(0);
      // Back from there it is paused, until they tap.
      finger.taps();
      await settled();
      runs(0, 1);
      view.unmount();
      expect(looks().map(({ watchedMs }) => watchedMs)).toEqual([3000]);
    });

    it('still ends in the background, and sends at once', async () => {
      const view = await open();
      await starts(0);
      runs(0, 2);
      await covers(view, true);
      goes('background');
      expect([looks().map(({ watchedMs }) => watchedMs), app.flushes]).toEqual([[2000], 1]);
    });

    it('still ends when the video goes while it is covered', async () => {
      const view = await open();
      await starts(0);
      runs(0, 2);
      await covers(view, true);
      view.unmount();
      expect(looks().map(({ watchedMs }) => watchedMs)).toEqual([2000]);
    });
  });

  it('counts each time the video starts over', async () => {
    const { unmount } = await open();
    await starts(0);
    runs(0, 20);
    act(() => player(0).emit('playToEnd'));
    await settled();
    expect(player(0).currentTime).toBe(0);
    runs(0, 3);
    unmount();
    expect(looks()).toMatchObject([{ replays: 1, furthestMs: 20_000 }]);
  });

  it('is of the account that opened the player', async () => {
    const { unmount } = await open();
    await starts(0);
    runs(0, 1);
    app.account = 2;
    unmount();
    expect(app.watched.map(({ account }) => account)).toEqual([1]);
  });
});

describe('nothing is said about', () => {
  it('their own videos', async () => {
    const live = { kind: 'live' } as const;
    const { unmount } = await open([
      shownRow(row({ id: 'video-1', isMine: true })),
      { ...shownPost(post({ id: 'video-2' })), stage: live },
    ]);
    await starts(0);
    runs(0, 3);
    unmount();
    expect(looks()).toEqual([]);
  });

  it('a video of somebody else that is not there for everybody', async () => {
    const { unmount } = await open([{ ...videos[0], stage: takenDown('CHECKING') }]);
    await starts(0);
    runs(0, 3);
    unmount();
    expect(looks()).toEqual([]);
  });

  it('a video an admin checks', async () => {
    const { unmount } = await open(videos.slice(0, 1), {
      list: undefined,
      review: { askForLinks: async (id) => app.links(id) as never },
    });
    await starts(0);
    runs(0, 3);
    unmount();
    expect(looks()).toEqual([]);
  });

  it('a video an admin opens to check a comment on it', async () => {
    const { unmount } = await open(videos.slice(0, 1), { list: undefined, isForWork: true });
    await starts(0);
    runs(0, 3);
    unmount();
    expect(looks()).toEqual([]);
  });

  it('how they watched, when they turned analytics off halfway', async () => {
    const { unmount } = await open();
    await starts(0);
    runs(0, 2);
    act(() => allowAnalytics(null));
    // On again before it ends doesn't cover what came before.
    act(() => allowAnalytics('second'));
    runs(0, 2);
    unmount();
    expect(looks()).toEqual([{ id: 'video-1', watchedAt: expect.any(String) }]);
  });
});

it('draws nothing while they watch', async () => {
  await open();
  await starts(0);
  runs(0, 0.5);
  const drawn = app.drawn.length;
  runs(0, 0.4);
  expect(app.drawn).toHaveLength(drawn);
});
