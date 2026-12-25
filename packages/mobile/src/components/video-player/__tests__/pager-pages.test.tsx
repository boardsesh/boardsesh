// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from './fake-app';
import { list } from './fake-list';
import { alive, mostWhile, settled, startOver } from './watching';

import { post, row, UPLOADING } from '../../../lib/climb-videos/__tests__/fixture';
import { goneVideos } from '../../../lib/climb-videos/gone-videos';
import { shownPost, shownRow, type ShownVideo } from '../../../lib/climb-videos/shown-video';
import { becomes, newest, players, reports } from '../../video-compare/__tests__/fake-video';
import { FILE_READ_AHEAD_BYTES } from '../../../lib/video-read-ahead';
import { appGoes, native } from '../../video-post/__tests__/fake-native';
import { openVideo, type VideoToWatch } from '../open-video';
import { VideoScreen } from '../VideoScreen';

// What every page keeps to itself while the others come and go.

const theirs = (count: number, isBy = (index: number) => `climber-${index}`) =>
  Array.from({ length: count }, (_, index) =>
    shownRow(row({ id: `video-${index}`, climber: { id: isBy(index), displayName: 'Kim', avatarUrl: null } })),
  );
const close = () => {};

async function open(videos: readonly ShownVideo[], more: Partial<VideoToWatch> = {}) {
  openVideo({ video: videos[0], list: { videos, from: { kind: 'climber', userId: 'kim' } }, ...more });
  const page = (onClose = close) => <VideoScreen id={videos[0].id} onClose={onClose} />;
  const { rerender } = render(page());
  await settled();
  return {
    same: () => rerender(page()),
    again: async () => {
      rerender(page(() => {}));
      await settled();
    },
  };
}
const on = (index: number) => within(screen.getByTestId(`page ${index}`));
const textOf = (index: number) => screen.getByTestId(`page ${index}`).textContent ?? '';
const pressOn = async (index: number, name: string) => {
  act(() => on(index).getByRole('button', { name }).click());
  await settled();
};
const stream = (index: number) => `/video-${index}.m3u8`;
const starts = async (index: number) => {
  becomes(stream(index), 'readyToPlay', 20);
  await settled();
  reports(stream(index), newest(stream(index)).currentTime);
};

beforeEach(() => {
  startOver();
  goneVideos.clear();
  app.links = async (id) => ({
    hlsUrl: `https://videos/${id}.m3u8`,
    mp4Url: '',
    posterUrl: '',
    expiresAt: new Date(Date.now() + 60 * 60_000).toISOString(),
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('a turn', () => {
  it('leaves the pages alone that it is not about', async () => {
    const { same } = await open(theirs(6));
    for (const index of [1, 2, 3]) {
      await list.dragsTo(index);
    }
    app.drawn.length = 0;
    list.reports(2.4 * 800);
    expect(screen.getByTestId('page 4')).not.toBeNull();
    // The one before those came back into the list, and the one after them was there all along.
    expect(new Set(app.drawn)).toEqual(new Set(['video-1', 'video-2', 'video-3']));
    await settled();
    app.drawn.length = 0;
    same();
    expect(app.drawn).toEqual([]);
  });
});

describe('a video that would not play', () => {
  const saysSo = (index: number) => on(index).queryByRole('button', { name: 'Try again' }) !== null;

  it.each([
    ['a swipe on and back', [1, 0]],
    ['a swipe further on and back', [1, 2, 1, 0]],
  ])('starts over after %s, also when it was the first one', async (_what, swipes) => {
    await open(theirs(4));
    becomes(stream(0), 'error');
    await settled();
    expect(saysSo(0)).toBe(true);
    for (const index of swipes) {
      await list.dragsTo(index);
    }
    expect(saysSo(0)).toBe(false);
    await starts(0);
    expect(newest(stream(0)).playing).toBe(true);
  });

  it('starts over as well when it was the links that did not come', async () => {
    const { links } = app;
    app.links = async () => Promise.reject(new TypeError('Network request failed'));
    await open(theirs(2));
    expect(saysSo(0)).toBe(true);
    await list.dragsTo(1);
    app.links = links;
    await list.dragsTo(0);
    expect(saysSo(0)).toBe(false);
    await starts(0);
    expect(newest(stream(0)).playing).toBe(true);
  });

  it('starts over when they come back to it from the one before', async () => {
    await open(theirs(3));
    await list.dragsTo(1);
    becomes(stream(1), 'error');
    await settled();
    expect(saysSo(1)).toBe(true);
    await list.dragsTo(0);
    await list.dragsTo(1);
    expect(saysSo(1)).toBe(false);
  });
});

describe('two players at most', () => {
  const twoSeen = async () => {
    await open(theirs(4));
    await starts(0);
    await list.dragsTo(1);
    await starts(1);
    expect(alive()).toHaveLength(2);
  };

  it('also back from the background, when the phone took both away', async () => {
    await twoSeen();
    vi.useFakeTimers();
    const most = await mostWhile(async () => {
      appGoes('background');
      becomes(stream(0), 'error');
      becomes(stream(1), 'error');
      appGoes('active');
      await act(async () => await vi.advanceTimersByTimeAsync(1500));
    });
    expect(most).toBeLessThanOrEqual(2);
    expect(alive().map(({ source }) => source)).toEqual([
      expect.objectContaining({ uri: 'https://videos/video-1.m3u8' }),
    ]);
    vi.useRealTimers();
    await list.dragsTo(0);
    expect(alive()).toHaveLength(2);
  });

  it('also when the links of both run out', async () => {
    vi.useFakeTimers();
    await twoSeen();
    const before = players.length;
    const most = await mostWhile(async () => {
      await act(async () => await vi.advanceTimersByTimeAsync(61 * 60_000));
    });
    expect([players.length > before, most]).toEqual([true, 1]);
  });
});

describe('how far the players read ahead on Android', () => {
  const read = () => players.map(({ source, bufferOptions }) => [source, bufferOptions?.maxBufferBytes ?? null]);
  const streamed = (id: string) => [expect.objectContaining({ uri: `https://videos/${id}.m3u8` }), null];

  it('is a little of a file on this phone, and up to the player for a stream, whichever came before it', async () => {
    native.os = 'android';
    const mine = post({ id: 'mine', status: UPLOADING, percent: 40 });
    app.posts = [mine];
    const [first, last] = theirs(2);
    const { again } = await open([first, shownPost(mine), last]);
    await list.dragsTo(1);
    const file = [mine.uri, FILE_READ_AHEAD_BYTES];
    expect(read()).toEqual([streamed('video-0'), file]);
    // It broke, and they try again.
    becomes(mine.uri, 'error');
    await settled();
    await pressOn(1, 'Try again');
    expect(read().slice(2)).toEqual([file]);
    // Live, and the queue has cleared the file under the player.
    app.posts = [{ ...mine, status: { kind: 'live' } }];
    await again();
    becomes(mine.uri, 'error');
    await settled();
    expect(read().slice(3)).toEqual([streamed('mine')]);
    await list.dragsTo(2);
    expect(read().slice(4)).toEqual([streamed('video-1')]);
  });
});

describe('one of their own that goes up again under another id', () => {
  const failed = post({ id: 'old', status: { kind: 'failed', reason: 'internal', canTryAgain: true } });
  const again = post({ id: 'new', status: UPLOADING, percent: 40 });
  const [first, ...rest] = theirs(5);
  const videos = [first, shownPost(failed), ...rest];
  /** So far that the page of it goes, and back. */
  const awayAndBack = async () => {
    for (const index of [2, 3, 4, 3, 2, 1]) {
      await list.dragsTo(index);
    }
  };
  const removes = async () => {
    app.done.length = 0;
    app.answers = [true];
    await pressOn(1, 'Stop posting');
    return app.done;
  };

  it('is the new one when they come back to its page, also to Stop posting', async () => {
    app.posts = [failed];
    const { again: draw } = await open(videos);
    await list.dragsTo(1);
    expect(textOf(1)).toContain('Try again');
    app.posts = [again];
    await draw();
    await awayAndBack();
    expect(textOf(1)).toContain('Uploading, 40%');
    expect(await removes()).toEqual(['discard new']);
  });

  it('is the new one when that happened while its page was gone', async () => {
    app.posts = [failed];
    await open(videos);
    await list.dragsTo(1);
    for (const index of [2, 3, 4]) {
      await list.dragsTo(index);
    }
    app.posts = [again];
    for (const index of [3, 2, 1]) {
      await list.dragsTo(index);
    }
    expect(textOf(1)).toContain('Uploading, 40%');
    expect(await removes()).toEqual(['discard new']);
  });

  it('is found on the server once this phone has forgotten it', async () => {
    app.posts = [failed];
    const { again: draw } = await open(videos);
    await list.dragsTo(1);
    app.posts = [again];
    await draw();
    await list.dragsTo(4);
    app.posts = [];
    app.rows = [row({ id: 'new', isMine: true })];
    await list.dragsTo(1);
    expect(textOf(1)).not.toContain('Uploading');
    expect(newest('/new.m3u8').released).toBe(false);
  });
});

describe('a video they reported, or whose climber they blocked', () => {
  const GONE = 'This video isn’t available any more.';

  it('has nothing on its page any more, also when the sheet they did it on is gone', async () => {
    await open(theirs(4, (index) => (index === 3 ? 'climber-1' : `climber-${index}`)));
    await list.dragsTo(1);
    await starts(1);
    await act(async () => goneVideos.hide(['video-1']));
    expect([textOf(1).includes(GONE), textOf(1).includes('Kim')]).toEqual([true, false]);
    expect(newest(stream(1)).released).toBe(true);
    await list.dragsTo(2);
    await list.dragsTo(3);
    expect(textOf(3)).toContain('Kim');
    await act(async () => goneVideos.hideClimber('climber-1'));
    expect(textOf(3)).toContain(GONE);
    // It did not go through, so it is back.
    await act(async () => goneVideos.show('climber-1'));
    expect(textOf(3)).not.toContain(GONE);
    expect(list.count()).toBe(5);
  });

  it('is still there for an admin who looks at a report', async () => {
    goneVideos.hide(['video-0']);
    await open(theirs(1), { review: { askForLinks: app.links as never }, list: undefined });
    expect(textOf(0)).not.toContain(GONE);
  });
});

describe('the last video', () => {
  it('names what comes after it: a page, and not a video', async () => {
    await open(theirs(2));
    expect(on(0).queryByRole('button', { name: 'Next video: watch-stage' })).not.toBeNull();
    await list.dragsTo(1);
    expect(on(1).queryByRole('button', { name: 'Next video: watch-stage' })).toBeNull();
    await pressOn(1, 'Last page: watch-stage');
    expect(screen.queryByTestId('end-page')).not.toBeNull();
  });
});
