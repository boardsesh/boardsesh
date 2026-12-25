// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from './fake-app';
import { list } from './fake-list';
import { has, press, settled, startOver } from './watching';

import { CREW_BOARD } from '../../../dev/fixtures/videos';
import { myRow, row } from '../../../lib/climb-videos/__tests__/fixture';
import { NO_PAGES, withFeedPage } from '../../../lib/climb-videos/feed-pages';
import { goneVideos } from '../../../lib/climb-videos/gone-videos';
import type { ClimbVideoFeed } from '../../../lib/video-post/climb-video-requests';
import { native } from '../../video-post/__tests__/fake-native';
import { openVideo } from '../open-video';
import { VideoScreen } from '../VideoScreen';

// Fresh beta in the player, from the page Home had.

const board = { boardName: 'kilter', layoutId: 1, angle: 40 };
const close = vi.fn();
const names = (from: number, count: number) => Array.from({ length: count }, (_, index) => `video-${from + index}`);
const page = (ids: readonly string[], changes: Partial<ClimbVideoFeed> = {}): ClimbVideoFeed => ({
  items: ids.map((id) => ({ reason: 'TRIED', video: row({ id, climbName: `climb of ${id}` }) })),
  endCursor: `after ${ids.at(-1)}`,
  hasMore: true,
  openForHome: true,
  ...changes,
});
const LAST = { hasMore: false, endCursor: null };
const refused = () => {
  const errors = [{ message: 'Invalid cursor', extensions: { code: 'BAD_USER_INPUT' } }];
  return Object.assign(new Error('Invalid cursor'), { response: { status: 200, errors } });
};

/** Opens the first video of the feed as Home does, or another one of them. */
async function open(first: ClimbVideoFeed, at = 0) {
  const { videos, ...feed } = withFeedPage(NO_PAGES, first, goneVideos.get());
  openVideo({ video: videos[at], list: { videos, from: { kind: 'feed', feed: { ...feed, board } } } });
  const screenOf = () => <VideoScreen id={videos[at].id} onClose={() => close()} />;
  const view = render(screenOf());
  await settled();
  return {
    again: async () => {
      view.rerender(screenOf());
      await settled();
    },
  };
}
const title = () => screen.queryByTestId('end-title')?.getAttribute('aria-label');
const text = () => document.body.textContent ?? '';
/** What the feed has, without the page after it. */
const count = () => list.count() - 1;

beforeEach(() => {
  startOver();
  goneVideos.clear();
  close.mockClear();
});
afterEach(cleanup);

describe('the reason of a video', () => {
  const because = (reason: string, video = row()) =>
    page([], { ...LAST, items: [{ reason: reason as ClimbVideoFeed['items'][number]['reason'], video }] });

  it.each([
    ['TRIED', 'You tried this'],
    ['YOUR_LEVEL', 'Your level at 40°'],
  ])('is under the names: %s', async (reason, words) => {
    await open(because(reason));
    expect(screen.getByText(words)).toBeTruthy();
    expect(text()).toContain('Floats Your Boat');
  });

  it('is read out with the video they come to', async () => {
    await open(page(names(1, 2), LAST));
    await list.dragsTo(1);
    expect(native.said.at(-1)).toMatch(/^Video 2 of 2, .*You tried this/);
  });

  it('is not there when this app does not know it, and nothing stands in for it', async () => {
    await open(because('SENT_BY_YOUR_CREW'));
    expect(text()).not.toMatch(/SENT_BY|why/);
    expect(text()).toContain('Floats Your Boat');
  });

  it('gives way to who sees the board of their own video', async () => {
    await open(because('TRIED', myRow({ board: CREW_BOARD })));
    expect(text()).toContain('Climbers without access only see Kilter Board');
    expect(screen.queryByText('You tried this')).toBeNull();
  });
});

describe('swiping through the feed', () => {
  it('asks for one page each time an end comes near, and never for the one after by itself', async () => {
    app.feed = async (after) => page(names(after === 'after video-5' ? 6 : 11, 5));
    await open(page(names(1, 5)));
    await list.dragsTo(2);
    expect(app.feedAsked).toEqual([]);
    await list.dragsTo(3);
    expect([app.feedAsked, count()]).toEqual([['after video-5'], 10]);
    await list.dragsTo(4);
    await list.dragsTo(7);
    expect(app.feedAsked).toHaveLength(1);
    await list.dragsTo(8);
    expect([app.feedAsked, count()]).toEqual([['after video-5', 'after video-10'], 15]);
  });

  it('goes on when a page is so short that they are still near the end', async () => {
    app.feed = async (after) => (after === 'after video-2' ? page(['video-3']) : page(names(4, 5)));
    await open(page(names(1, 2)), 1);
    await settled();
    expect([app.feedAsked, count()]).toEqual([['after video-2', 'after video-3'], 8]);
  });

  it('leaves out a video it already has', async () => {
    app.feed = async () => page(['video-2', 'video-3', 'video-3'], LAST);
    await open(page(names(1, 2)));
    await settled();
    expect(count()).toBe(3);
  });

  it('starts over once when the server does not take its place any more, without what they have seen', async () => {
    app.feed = async (after) => {
      if (after !== null) {
        throw refused();
      }
      return page(['video-2', 'video-1', 'video-7']);
    };
    await open(page(names(1, 2)));
    await settled();
    // From the top, and then the new place is refused as well: that is a failure, and no second start.
    expect(app.feedAsked.slice(0, 2)).toEqual(['after video-2', { after: null, first: 20 }]);
    // The two they have stay where they are, whatever the order is now.
    expect([count(), screen.getByTestId('page 0').textContent]).toEqual([
      3,
      expect.stringContaining('climb of video-1'),
    ]);
    await list.dragsTo(2);
    await settled();
    expect(app.feedAsked).toEqual(['after video-2', { after: null, first: 20 }, 'after video-7']);
    await list.dragsTo(3);
    expect(title()).toBe('The rest of the videos didn’t load.');
  });

  it('does not start over for another failure, and tries the same place again when they ask', async () => {
    app.feed = async () => {
      throw new Error('Network request failed');
    };
    await open(page(names(1, 2)));
    await list.dragsTo(2);
    expect([app.feedAsked, title()]).toEqual([['after video-2'], 'The rest of the videos didn’t load.']);
    app.feed = async () => page(['video-3'], LAST);
    press('Try again');
    await settled();
    expect([app.feedAsked.at(-1), count()]).toEqual(['after video-2', 3]);
  });

  it('starts over once more for each time they ask, when its place is refused again', async () => {
    app.feed = async (after) => {
      if (after !== null) {
        throw refused();
      }
      return page(['video-1', 'video-2', 'video-7']);
    };
    await open(page(names(1, 2)));
    await list.dragsTo(3);
    expect([app.feedAsked.length, title()]).toEqual([3, 'The rest of the videos didn’t load.']);
    app.feed = async (after) => {
      if (after !== null) {
        throw refused();
      }
      return page(['video-1', 'video-8'], LAST);
    };
    press('Try again');
    await settled();
    expect(app.feedAsked.slice(3)).toEqual(['after video-7', { after: null, first: 20 }]);
    expect(count()).toBe(4);
  });

  it('asks for the first page again when starting over did not work', async () => {
    app.feed = async (after) => {
      throw after === null ? new Error('Network request failed') : refused();
    };
    await open(page(names(1, 2)));
    await list.dragsTo(2);
    app.feed = async () => page(['video-3'], LAST);
    press('Try again');
    await settled();
    expect(app.feedAsked).toEqual(['after video-2', { after: null, first: 20 }, { after: null, first: 20 }]);
    expect(count()).toBe(3);
  });

  it('asks once for two taps on Try again', async () => {
    app.feed = async () => {
      throw new Error('Network request failed');
    };
    await open(page(names(1, 2)));
    await list.dragsTo(2);
    app.feed = async () => page(['video-3'], LAST);
    const again = screen.getByRole('button', { name: 'Try again' });
    // Both before anything is drawn again.
    await act(async () => {
      again.click();
      again.click();
    });
    await settled();
    expect(app.feedAsked).toHaveLength(2);
  });

  it('does not bring back a climber who was blocked while the player is open', async () => {
    const pats = (id: string) => row({ id, climber: { id: 'pat', displayName: 'Pat', avatarUrl: null } });
    app.feed = async () => ({
      ...page(['video-6'], LAST),
      items: [pats('video-5'), row({ id: 'video-6' })].map((video) => ({ reason: 'TRIED' as const, video })),
    });
    await open(page(names(1, 4)));
    act(() => goneVideos.hideClimber('pat'));
    await list.dragsTo(3);
    expect([app.feedAsked.length, count()]).toEqual([1, 5]);
  });

  it('does not go on by itself after a page with nothing new', async () => {
    app.feed = async (after) => page(names(1, 2), { endCursor: `${after}, on` });
    await open(page(names(1, 2)));
    await list.dragsTo(2);
    await settled();
    expect(app.feedAsked).toHaveLength(1);
    app.feed = async () => page(['video-3'], LAST);
    press('Try again');
    await settled();
    expect([app.feedAsked.at(-1), count()]).toEqual(['after video-2, on', 3]);
  });
});

describe('after the last video of the feed', () => {
  it('says they are up to date, and offers no Add video', async () => {
    app.posting = { picking: false, takesLong: false, pick: () => {}, addLink: () => {} };
    await open(page(['one'], LAST));
    await list.dragsTo(1);
    expect(title()).toBe('You’re up to date');
    expect(native.said.at(-1)).toBe('You’re up to date');
    expect([has('Add video'), app.feedAsked]).toEqual([false, []]);
  });

  it('does not say so while more is on its way', async () => {
    let answer = (_page: ClimbVideoFeed) => {};
    app.feed = () => new Promise((resolve) => (answer = resolve));
    await open(page(['one']));
    await list.dragsTo(1);
    expect(title()).not.toBe('You’re up to date');
    await act(async () => answer(page(['two'], LAST)));
    expect([count(), app.feedAsked]).toEqual([2, ['after one']]);
  });

  it('closes for the next account, with what it had', async () => {
    const { again } = await open(page(names(1, 2), LAST));
    app.account = 2;
    await again();
    expect(close).toHaveBeenCalled();
  });
});
