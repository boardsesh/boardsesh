// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';
import { app, resetApp } from './fake-app';
import { finger } from './fake-gestures';
import './player-harness';

import { myRow, row } from '../../../lib/climb-videos/__tests__/fixture';
import { shownRow } from '../../../lib/climb-videos/shown-video';
import { takenDown } from '../../../dev/fixtures/videos';
import { FROM_THE_START } from '../../video-compare/compare-deck';
import { becomes, newest, players, reports } from '../../video-compare/__tests__/fake-video';
import { resetNative, styleOf } from '../../video-post/__tests__/fake-native';
import type { PageParts } from '../FeedPage';
import { openVideo, type VideoToWatch } from '../open-video';
import { VideoScreen } from '../VideoScreen';
import { VideoPage } from '../VideoPage';
import type { ReadPlace } from '../WatchPlayer';

const STREAM = '.m3u8';
const climb = { uuid: 'climb-1', name: 'Floats Your Boat', difficulty: '6a/V3' } as Climb;
const board = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2', angle: 40 };
const settled = () => act(async () => {});
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const has = (name: string) => screen.queryByRole('button', { name }) !== null;
const player = () => newest(STREAM);
/** The names, the rail and the fade behind them. */
const words = () => {
  const { opacity, pointerEvents } = styleOf(screen.getByTestId('page-words'));
  return { opacity, pointerEvents };
};
const SHOWN = { opacity: 1, pointerEvents: 'box-none' };
const AWAY = { opacity: 0, pointerEvents: 'none' };

async function watch(video = shownRow(row()), from: Partial<VideoToWatch> = { climb, board }) {
  openVideo({ video, ...from });
  const view = render(<VideoScreen id="video-1" onClose={() => {}} />);
  await settled();
  return view;
}
async function plays(length = 20) {
  becomes(STREAM, 'readyToPlay', length);
  await settled();
  reports(STREAM, player().currentTime);
}

beforeEach(() => {
  resetApp();
  resetNative();
  players.length = 0;
  app.links = async () => ({ hlsUrl: 'https://videos/1.m3u8', mp4Url: '', posterUrl: '', expiresAt: '' });
});
afterEach(cleanup);

describe('speed', () => {
  it('is one tap away, and says which one is chosen', async () => {
    await watch();
    await plays();
    const chosen = () =>
      ['Normal speed', 'Three-quarter speed', 'Half speed', 'Quarter speed'].filter(
        (name) => screen.getByRole('button', { name }).getAttribute('aria-selected') === 'true',
      );
    expect(chosen()).toEqual(['Normal speed']);
    press('Three-quarter speed');
    expect([chosen(), player().playbackRate, player().playing]).toEqual([['Three-quarter speed'], 0.75, true]);
    press('Quarter speed');
    expect([chosen(), player().playbackRate]).toEqual([['Quarter speed'], 0.25]);
  });

  it('never reaches a player that stands still, because on iPhone that would start it', async () => {
    await watch();
    await plays();
    finger.taps();
    const rates: number[] = [];
    const paused = player();
    let rate = paused.playbackRate;
    Object.defineProperty(paused, 'playbackRate', {
      get: () => rate,
      set: (next: number) => {
        rates.push(next);
        rate = next;
        paused.playing = true;
      },
    });
    press('Half speed');
    expect([paused.playing, rates]).toEqual([false, []]);
    press('Play');
    expect([paused.playing, rates]).toEqual([true, [0.5]]);
  });

  it('clears the footage below 1×, and stops the finger from hitting what went', async () => {
    await watch();
    await plays();
    expect(words()).toEqual(SHOWN);
    press('Half speed');
    expect(words()).toEqual(AWAY);
    expect([has('Close'), has('Half speed')]).toEqual([true, true]);
    press('Normal speed');
    expect(words()).toEqual(SHOWN);
  });

  it('takes nothing away from a screen reader', async () => {
    app.screenReader = true;
    await watch();
    await plays();
    press('Quarter speed');
    expect(words()).toEqual(SHOWN);
    expect(has('Floats Your Boat, V3 · 40°')).toBe(true);
  });
});

describe('the bar', () => {
  it('has the sound and the time, and what takes a move apart once it is paused or slow', async () => {
    await watch();
    await plays();
    reports(STREAM, 7);
    const parts = () => ['Turn sound on', 'Play', 'Pause', 'Back one frame', 'Forward one frame'].filter(has);
    expect(document.body.textContent).toContain('0:07 / 0:20');
    expect(parts()).toEqual(['Turn sound on']);
    press('Half speed');
    expect(parts()).toEqual(['Pause', 'Back one frame', 'Forward one frame']);
    press('Normal speed');
    finger.taps();
    expect(parts()).toEqual(['Play', 'Back one frame', 'Forward one frame']);
  });

  it('clears the footage for a frame step, until the video plays on', async () => {
    await watch();
    await plays();
    reports(STREAM, 7);
    finger.taps();
    expect(words()).toEqual(SHOWN);
    press('Forward one frame');
    expect(player().currentTime).toBeCloseTo(7 + 1 / 30);
    expect(words()).toEqual(AWAY);
    press('Play');
    expect(words()).toEqual(SHOWN);
  });
});

describe('a finger on the footage', () => {
  it('pauses as soon as a tap is over, and plays with the next one', async () => {
    await watch();
    finger.taps();
    await plays();
    expect(player().playing).toBe(true);
    finger.taps();
    expect(player().playing).toBe(false);
    finger.taps();
    expect(player().playing).toBe(true);
  });

  it('plays slowly while it is held, at the slow speed they used last', async () => {
    await watch();
    await plays();
    finger.holds();
    expect([player().playbackRate, words()]).toEqual([0.5, AWAY]);
    finger.letsGo();
    expect([player().playbackRate, player().playing, words()]).toEqual([1, true, SHOWN]);
    press('Quarter speed');
    press('Normal speed');
    finger.holds();
    expect(player().playbackRate).toBe(0.25);
    finger.letsGo();
    expect(player().playbackRate).toBe(1);
  });

  it('keeps going slowly under a thumb that rolls, while a tap has to stay put', async () => {
    await watch();
    await plays();
    expect(['hold', 'tap'].map((kind) => finger.settings(kind as 'hold' | 'tap').get('maxDistance'))).toEqual([60, 10]);
  });

  it('leaves a paused video paused after a hold', async () => {
    await watch();
    await plays();
    finger.taps();
    finger.holds();
    expect([player().playing, player().playbackRate]).toEqual([true, 0.5]);
    finger.letsGo();
    expect(player().playing).toBe(false);
    press('Play');
    expect([player().playing, player().playbackRate]).toEqual([true, 1]);
  });

  it('scrubs from where the video is, and plays on after', async () => {
    await watch();
    await plays();
    reports(STREAM, 5);
    finger.startsToDrag();
    expect([player().playing, words()]).toEqual([false, AWAY]);
    // A quarter of the width is a quarter of the video.
    const { width } = styleOf(screen.getByTestId('watch-stage').firstElementChild);
    finger.endsDrag(Number(width) / 4);
    expect(player().currentTime).toBeCloseTo(10);
    reports(STREAM, 10);
    expect([player().playing, words()]).toEqual([true, SHOWN]);
  });

  it('leaves a drag up or down, and the edges of the screen, to others', async () => {
    await watch();
    await plays();
    const drag = finger.settings('pan');
    expect([drag.get('failOffsetY'), drag.get('hitSlop')]).toEqual([[-10, 10], { left: -24, right: -24 }]);
  });
});

describe('a screen reader', () => {
  it('plays and pauses on the video itself, which is the only way at 1×', async () => {
    await watch();
    await plays();
    expect(screen.getByLabelText('Video by Kim').getAttribute('data-role')).toBe('button');
    press('double tap: watch-stage');
    expect(player().playing).toBe(false);
  });
});

describe('at the end', () => {
  it('starts over', async () => {
    await watch();
    await plays();
    reports(STREAM, 20);
    act(() => player().emit('playToEnd'));
    reports(STREAM, 0);
    expect([player().currentTime, player().playing]).toEqual([0, true]);
  });
});

describe('the rail', () => {
  it('has Compare and the climb, and nothing that does nothing', async () => {
    app.compare = vi.fn();
    await watch();
    await plays();
    expect(has('Compare')).toBe(true);
    fireEvent.click(screen.getByTestId('climb picture'));
    press('Floats Your Boat, V3 · 40°');
    expect(app.done).toEqual(['open the climb', 'open the climb']);
  });

  it('has no picture, and the climb is only words, when this phone does not know the climb', async () => {
    app.knowsClimb = false;
    await watch(shownRow(row()), {});
    expect(screen.queryByTestId('climb picture')).toBeNull();
    expect(has('Floats Your Boat, V3 · 40°')).toBe(false);
    expect(screen.getByLabelText('Floats Your Boat, V3 · 40°')).toBeTruthy();
  });

  it('is empty for an admin who checks a report', async () => {
    app.compare = vi.fn();
    const links = async () => ({ hlsUrl: 'https://videos/1.m3u8', mp4Url: '', posterUrl: '', expiresAt: '' });
    await watch(shownRow(row()), { review: { askForLinks: links } });
    await plays();
    expect([has('Compare'), has('Follow'), screen.queryByTestId('climb picture')]).toEqual([false, false, null]);
    expect(player().playing).toBe(true);
  });

  it('keeps the climb of their own that was taken down, with See why next to their name', async () => {
    await watch({ ...shownRow(myRow()), stage: takenDown('DID_NOT_AGREE') });
    expect([has('Compare'), has('Follow'), has('See why')]).toEqual([false, false, true]);
    expect(screen.getByTestId('climb picture')).toBeTruthy();
    expect(document.body.textContent).toContain('This video was taken down.');
    // Its state is where the board would be.
    expect(document.body.textContent).not.toContain('Kilter');
  });
});

describe('the page around the player', () => {
  /** What the page keeps, and where the video is on it. */
  const parts = () => {
    const stage = screen.getByTestId('watch-stage');
    const { left, top, width, height } = styleOf(stage.firstElementChild);
    return {
      kept: [stage, screen.getByTestId('page-words'), screen.getByTestId('scrubber'), screen.getByText('Follow')],
      frame: { left, top, width: Number(width), height: Number(height) },
    };
  };

  it('stays when the link arrives, with the cover exactly where the video goes on', async () => {
    let arrive = (_links: unknown) => {};
    app.links = () => new Promise((resolve) => (arrive = resolve));
    await watch(shownRow(row({ width: 1080, height: 1920 })));
    const before = parts();
    expect(before.frame.width / before.frame.height).toBeCloseTo(9 / 16);
    expect(screen.queryByTestId('frames')).toBeNull();
    await act(async () => arrive({ hlsUrl: 'https://videos/1.m3u8', mp4Url: '', posterUrl: '', expiresAt: '' }));
    await plays();
    expect(screen.getByTestId('frames')).toBeTruthy();
    const after = parts();
    expect(after.frame).toEqual(before.frame);
    after.kept.forEach((each, index) => expect(each).toBe(before.kept[index]));
  });

  it('stays while something lies on top of it, and stands where it was', async () => {
    const { rerender } = await watch();
    await plays();
    reports(STREAM, 7);
    const { kept } = parts();
    app.focused = false;
    rerender(<VideoScreen id="video-1" onClose={() => {}} />);
    await settled();
    expect(screen.queryByTestId('frames')).toBeNull();
    expect(document.body.textContent).toContain('7 of 12.3');
    parts().kept.forEach((each, index) => expect(each).toBe(kept[index]));
  });

  it('has the names again when there is something to say instead of a video', async () => {
    await watch();
    await plays();
    press('Half speed');
    expect(words()).toEqual(AWAY);
    app.links = async () => {
      throw new Error('no signal');
    };
    becomes(STREAM, 'error');
    await settled();
    expect(document.body.textContent).toContain('The video didn’t load.');
    expect(words()).toEqual(SHOWN);
  });
});

describe('one page with a player of its own', () => {
  const page: PageParts = {
    label: 'Video by Kim',
    size: null,
    still: null,
    names: null,
    rail: null,
    menu: [],
    onClose: () => {},
    sound: null,
  };
  const watchable = {
    key: 'links-1',
    source: { uri: 'https://videos/1.m3u8' },
    seconds: 20,
    kept: null,
    onBroke: () => {},
  };
  const place: { current: ReadPlace } = { current: () => ({ opening: FROM_THE_START, runs: true }) };
  beforeEach(() => {
    place.current = () => ({ opening: FROM_THE_START, runs: true });
  });
  /** A new link is another key, and so another player. */
  const one = (isActive: boolean, key = 'links-1') => (
    <VideoPage
      page={page}
      watchable={{ ...watchable, key }}
      isActive={isActive}
      notice={null}
      seconds={20}
      place={place}
      hasControls
    />
  );

  it('waits until it is in front, and goes on where it was when it is again', async () => {
    const { rerender } = render(one(false));
    await plays();
    expect(player().playing).toBe(false);
    rerender(one(true));
    expect(player().playing).toBe(true);
    reports(STREAM, 6);
    rerender(one(false));
    expect(player().playing).toBe(false);
    rerender(one(true));
    expect([player().playing, player().currentTime]).toEqual([true, 6]);
    finger.taps();
    rerender(one(false));
    rerender(one(true));
    // They paused it, so it stays that way.
    expect(player().playing).toBe(false);
  });

  it.each(['hold', 'drag'] as const)(
    'gets no speed or pause from a %s that its last player was under',
    async (kind) => {
      const { rerender } = render(one(true));
      await plays();
      reports(STREAM, 6);
      const start = () => (kind === 'hold' ? finger.holds() : finger.startsToDrag());
      start();
      rerender(one(true, 'links-2'));
      await plays();
      expect([players.length, player().currentTime, player().playbackRate, player().playing]).toEqual([2, 6, 1, true]);
      // The old touch ends late, and has nothing to say any more.
      if (kind === 'hold') {
        finger.letsGo();
      } else {
        finger.endsDrag(0);
      }
      expect([player().playbackRate, player().playing]).toEqual([1, true]);

      finger.taps();
      start();
      rerender(one(true, 'links-3'));
      await plays();
      expect([players.length, player().playbackRate, player().playing]).toEqual([3, 1, false]);
    },
  );

  it('forgets a hold whose end never came', async () => {
    const { rerender } = render(one(true));
    await plays();
    finger.holds();
    rerender(one(true, 'links-2'));
    await plays();
    press('Quarter speed');
    finger.holds();
    finger.letsGo();
    expect(player().playbackRate).toBe(0.25);
  });

  it('keeps the speed they picked, and what a hold plays at, for the next player', async () => {
    const { rerender } = render(one(true));
    await plays();
    press('Quarter speed');
    rerender(one(true, 'links-2'));
    await plays();
    expect(player().playbackRate).toBe(0.25);
    press('Normal speed');
    finger.holds();
    expect(player().playbackRate).toBe(0.25);
    finger.letsGo();
    expect(player().playbackRate).toBe(1);
  });
});
