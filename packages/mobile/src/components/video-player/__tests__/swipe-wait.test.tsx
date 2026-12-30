// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allowAnalytics, app } from './fake-app';
import { list } from './fake-list';
import { settled, startOver } from './watching';

import { row } from '../../../lib/climb-videos/__tests__/fixture';
import { shownRow } from '../../../lib/climb-videos/shown-video';
import { becomes, newest, reports } from '../../video-compare/__tests__/fake-video';
import { native } from '../../video-post/__tests__/fake-native';
import { openVideo } from '../open-video';
import { VideoScreen } from '../VideoScreen';

// How long the first swipe took, as analytics hears it.

const videos = [1, 2, 3].map((number) => shownRow(row({ id: `video-${number}` })));
async function open(index = 0) {
  openVideo({ video: videos[index], list: { videos, from: { kind: 'climber', userId: 'kim' } } });
  // Another way to close each time, or React would leave the pages as they are.
  const page = () => <VideoScreen id={videos[index].id} onClose={() => {}} />;
  const view = render(page());
  await settled();
  const again = async () => {
    view.rerender(page());
    await settled();
  };
  return { ...view, again };
}
const stream = (index: number) => `/video-${index + 1}.m3u8`;
const loads = async (index: number, bufferedPosition = 0) => {
  becomes(stream(index), 'readyToPlay', 20);
  await settled();
  newest(stream(index)).bufferedPosition = bufferedPosition;
  reports(stream(index), 0);
  await settled();
};
/** The phone says that the picture moves. */
const plays = (index: number) => act(() => newest(stream(index)).emit('playingChange'));
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const goes = (next: 'active' | 'background') => act(() => native.appState.forEach((listener) => listener(next)));
/** Without the opening of the player, which is counted too. */
const swipes = () => app.tracked.filter(({ name }) => name === 'Video Swipe Timed');
const timed = (properties: object) => ({ name: 'Video Swipe Timed', properties });

beforeEach(() => {
  startOver();
  vi.useFakeTimers();
  app.links = async (id) => ({ hlsUrl: `https://videos/${id}.m3u8`, mp4Url: '', posterUrl: '', expiresAt: '' });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the first swipe', () => {
  it('is timed until the next video plays, and says that it was ready, without a word on which it was', async () => {
    await open();
    await loads(0, 12);
    await loads(1);
    plays(0);
    await list.dragsTo(1);
    await pass(120);
    plays(1);
    expect(swipes()).toEqual([timed({ outcome: 'played', wait_ms: 120, preloaded: true, metered: false })]);
  });

  it('goes on when the list reports the same page twice before it is drawn', async () => {
    await open();
    act(() => {
      list.reports(0.6 * native.window.height);
      list.reports(0.8 * native.window.height);
    });
    await settled();
    await loads(1);
    plays(1);
    expect(swipes().map(({ properties }) => properties)).toEqual([expect.objectContaining({ outcome: 'played' })]);
  });

  it('is not over because the video they leave goes on for a moment', async () => {
    await open();
    await loads(0);
    act(() => {
      list.reports(0.6 * native.window.height);
      newest(stream(0)).emit('playingChange');
    });
    expect(swipes()).toEqual([]);
  });

  it('is not timed when something else comes over the video', async () => {
    const { again, unmount } = await open();
    await list.dragsTo(1);
    app.focused = false;
    await again();
    app.focused = true;
    await again();
    await loads(1);
    plays(1);
    unmount();
    expect(swipes()).toEqual([]);
  });

  it('is not timed under another screen either when there was no player yet', async () => {
    app.links = () => new Promise(() => {});
    const { again, unmount } = await open();
    await list.dragsTo(1);
    app.focused = false;
    await again();
    await pass(30_000);
    unmount();
    expect(swipes()).toEqual([]);
  });

  it('is the next one when they take this one back at once, and has left when they do so later', async () => {
    await open();
    await list.dragsTo(1);
    await pass(999);
    await list.dragsTo(0);
    expect(swipes()).toEqual([]);
    await list.dragsTo(1);
    await pass(1000);
    await list.dragsTo(0);
    await list.dragsTo(1);
    await loads(1);
    plays(1);
    expect(swipes()).toEqual([timed({ outcome: 'left', wait_ms: 1000, preloaded: false, metered: false })]);
  });

  it('says that the video was ready when it got so only after they took the swipe back', async () => {
    await open();
    await list.dragsTo(1);
    await list.dragsTo(0);
    await loads(1);
    await loads(0, 12);
    await list.dragsTo(1);
    await pass(11);
    plays(1);
    expect(swipes()).toEqual([timed({ outcome: 'played', wait_ms: 11, preloaded: true, metered: false })]);
  });

  it('has left when they go on to the one after it, however soon', async () => {
    await open();
    await list.dragsTo(1);
    await pass(500);
    await list.dragsTo(2);
    await loads(2);
    plays(2);
    expect(swipes()).toEqual([timed({ outcome: 'left', wait_ms: 500, preloaded: false, metered: false })]);
  });

  it('is the only one, however many they watch and however often it stops', async () => {
    const { unmount } = await open();
    for (const index of [0, 1, 2]) {
      await list.dragsTo(index);
      await loads(index);
      plays(index);
      plays(index);
    }
    unmount();
    expect(swipes()).toEqual([timed({ outcome: 'played', wait_ms: 0, preloaded: false, metered: false })]);
  });

  it('says so when they are gone before it played, and when it did not', async () => {
    app.isMetered = true;
    const { unmount } = await open();
    await list.dragsTo(1);
    await pass(900);
    unmount();
    await open();
    await list.dragsTo(1);
    becomes(stream(1), 'error');
    await settled();
    expect(swipes()).toEqual([
      timed({ outcome: 'left', wait_ms: 900, preloaded: false, metered: true }),
      timed({ outcome: 'failed', wait_ms: 0, preloaded: false, metered: true }),
    ]);
  });

  it('is not one back, or to the last page', async () => {
    const view = await open(1);
    await list.dragsTo(0);
    await loads(0);
    plays(0);
    await list.dragsTo(1);
    view.unmount();
    const { unmount } = await open(2);
    await list.dragsTo(3);
    unmount();
    expect(swipes()).toEqual([]);
  });

  it('does not count time in another app', async () => {
    const { unmount } = await open();
    await list.dragsTo(1);
    goes('background');
    await pass(60_000);
    goes('active');
    await loads(1);
    plays(1);
    unmount();
    expect(swipes()).toEqual([]);
  });

  it('goes nowhere without their own Allow, also when they take that back while they wait', async () => {
    allowAnalytics(null);
    const first = await open();
    await list.dragsTo(1);
    await loads(1);
    plays(1);
    first.unmount();
    allowAnalytics('first');
    const second = await open();
    await list.dragsTo(1);
    allowAnalytics(null);
    second.unmount();
    expect(swipes()).toEqual([]);
  });
});
