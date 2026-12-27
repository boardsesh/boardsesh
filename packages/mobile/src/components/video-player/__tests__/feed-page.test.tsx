// @vitest-environment jsdom
import type { ReactElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from './fake-app';
import { finger } from './fake-gestures';
import {
  alive,
  AWAY,
  has,
  mostWhile,
  pickSpeed,
  player,
  plays,
  press,
  settled,
  SHOWN,
  startOver,
  STREAM,
  watch,
  words,
} from './watching';

import { myRow, row } from '../../../lib/climb-videos/__tests__/fixture';
import { shownRow } from '../../../lib/climb-videos/shown-video';
import { takenDown } from '../../../dev/fixtures/videos';
import { FROM_THE_START } from '../../video-compare/compare-deck';
import { becomes, players, reports } from '../../video-compare/__tests__/fake-video';
import { styleOf } from '../../video-post/__tests__/fake-native';
import type { PageParts } from '../FeedPage';
import { UNDER_NAMES } from '../page-layout';
import { VideoScreen } from '../VideoScreen';
import { limitsFor } from '../read-limits';
import { VideoPage } from '../VideoPage';
import type { ReadPlace } from '../WatchPlayer';

beforeEach(startOver);
afterEach(cleanup);

describe('speed', () => {
  it('is behind one button, and says which one is chosen', async () => {
    await watch();
    await plays();
    const chosen = () =>
      ['Double speed', 'Normal speed', 'Three-quarter speed', 'Half speed', 'Quarter speed'].filter(
        (name) => screen.getByRole('button', { name }).getAttribute('aria-selected') === 'true',
      );
    expect(screen.getByRole('button', { name: 'Speed' }).dataset.value).toBe('Normal speed');
    press('Speed');
    expect([chosen(), player().playing]).toEqual([['Normal speed'], true]);
    pickSpeed('Three-quarter speed');
    expect([chosen(), player().playbackRate, player().playing]).toEqual([['Three-quarter speed'], 0.75, true]);
    pickSpeed('Quarter speed');
    expect([chosen(), player().playbackRate]).toEqual([['Quarter speed'], 0.25]);
    pickSpeed('Double speed');
    expect([chosen(), player().playbackRate]).toEqual([['Double speed'], 2]);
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
    pickSpeed('Half speed');
    expect([paused.playing, rates]).toEqual([false, []]);
    finger.taps();
    expect([paused.playing, rates]).toEqual([true, [0.5]]);
  });

  it('clears the footage below 1×, and stops the finger from hitting what went', async () => {
    await watch();
    await plays();
    expect(words()).toEqual(SHOWN);
    pickSpeed('Half speed');
    expect(words()).toEqual(AWAY);
    expect([has('Close'), has('Half speed')]).toEqual([true, true]);
    pickSpeed('Normal speed');
    expect(words()).toEqual(SHOWN);
  });

  it('takes nothing away from a screen reader', async () => {
    app.screenReader = true;
    await watch();
    await plays();
    pickSpeed('Quarter speed');
    expect(words()).toEqual(SHOWN);
    expect(has('Floats Your Boat, V3 · 40°')).toBe(true);
  });
});

describe('a frame step', () => {
  it('clears the footage, until the video plays on', async () => {
    await watch();
    await plays();
    reports(STREAM, 7);
    finger.taps();
    expect(words()).toEqual(SHOWN);
    await screen.findByRole('button', { name: 'Forward one frame' });
    press('Forward one frame');
    expect(player().currentTime).toBeCloseTo(7 + 1 / 30);
    expect(words()).toEqual(AWAY);
    finger.taps();
    expect(words()).toEqual(SHOWN);
  });
});

describe('a screen reader', () => {
  it('plays and pauses on the video itself, which is the only way at 1×', async () => {
    await watch();
    await plays();
    expect(screen.getByLabelText('Video by Kim').getAttribute('data-role')).toBe('button');
    expect(screen.queryByRole('button', { name: 'activate: watch-stage' })).toBeNull();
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
    expect(app.isFromClimb).toBe(true);
    expect(screen.getByRole('button', { name: 'Floats Your Boat, V3 · 40°' }).title).toBe(
      'Closes the video and opens the climb',
    );
  });

  it('has no picture, and the climb is only words, when this phone does not know the climb', async () => {
    app.knowsClimb = false;
    await watch(shownRow(row()), {});
    expect(screen.queryByTestId('climb picture')).toBeNull();
    expect(has('Floats Your Boat, V3 · 40°')).toBe(false);
    expect(screen.getByLabelText('Floats Your Boat, V3 · 40°').title).toBe('');
    expect(app.isFromClimb).toBe(false);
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

it('is dark behind the names from well above them, wherever they stand', async () => {
  await watch();
  const fade = styleOf(screen.getByTestId('fade'));
  const [names] = screen.getByTestId('page-words').querySelectorAll('[data-style]:not([data-testid])');
  const lastLine = Number(styleOf(names).bottom) + UNDER_NAMES;
  // Who, the climb and the board at the usual text size, with the gaps between them.
  const tall = 44 + 4 + 28 + 4 + 18;
  // Higher names need a higher fade, or the climber's name has next to nothing behind it.
  const above = Number(fade.bottom) + Number(fade.height) - (lastLine + tall);
  expect(above).toBeGreaterThan(tall / 2);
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
    pickSpeed('Half speed');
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
    names: <button>Open Blochaus</button>,
    rail: null,
    menu: [],
    onClose: () => {},
    sound: null,
    like: null,
  };
  const watchable = {
    key: 'links-1',
    source: { uri: 'https://videos/1.m3u8' },
    seconds: 20,
    kept: null,
    onBroke: () => {},
  };
  const look = { hear: () => {}, replay: () => {} };
  const onNews = () => {};
  const place: { current: ReadPlace } = { current: () => ({ opening: FROM_THE_START, runs: true }) };
  beforeEach(() => {
    place.current = () => ({ opening: FROM_THE_START, runs: true });
  });
  /** A new link is another key, and so another player. */
  const one = (isActive: boolean, key = 'links-1', isNext = false) => (
    <VideoPage
      page={page}
      watchable={{ ...watchable, key }}
      isActive={isActive}
      isNext={isNext}
      limits={limitsFor({ isActive, isStalled: false, isMetered: false })}
      onNews={onNews}
      notice={null}
      seconds={20}
      place={place}
      look={look}
      hasControls
    />
  );
  /** A player is made a moment after it may be, once the last one is gone. */
  const show = async (video: ReactElement) => {
    const view = render(video);
    await settled();
    const rerender = async (next: ReactElement) => {
      view.rerender(next);
      await settled();
    };
    return { rerender };
  };

  it('loads before its turn when it is the next one, and starts when it is in front', async () => {
    const { rerender } = await show(one(false, 'links-1', true));
    await plays();
    expect([players.length, player().playing, player().muted]).toEqual([1, false, true]);
    await rerender(one(true));
    expect([players.length, player().playing]).toEqual([1, true]);
  });

  it('waits until it is in front, and goes on where it was when it is again', async () => {
    const { rerender } = await show(one(false));
    expect(players).toEqual([]);
    await rerender(one(true));
    await plays();
    expect(player().playing).toBe(true);
    reports(STREAM, 6);
    await rerender(one(false));
    expect(player().playing).toBe(false);
    await rerender(one(true));
    expect([player().playing, player().currentTime]).toEqual([true, 6]);
    finger.taps();
    await rerender(one(false));
    await rerender(one(true));
    // They paused it, so it stays that way.
    expect(player().playing).toBe(false);
  });

  it.each(['hold', 'drag'] as const)(
    'gets no speed or pause from a %s that its last player was under',
    async (kind) => {
      const { rerender } = await show(one(true));
      await plays();
      reports(STREAM, 6);
      const start = () => (kind === 'hold' ? finger.holds() : finger.startsToDrag());
      start();
      await rerender(one(true, 'links-2'));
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
      await rerender(one(true, 'links-3'));
      await plays();
      expect([players.length, player().playbackRate, player().playing]).toEqual([3, 1, false]);
    },
  );

  it('goes on as they left it after a drag that the phone took away', async () => {
    const { rerender } = await show(one(true));
    await plays();
    finger.startsToDrag();
    finger.losesDrag(0);
    pickSpeed('Quarter speed');
    finger.taps();
    finger.taps();
    await rerender(one(true, 'links-2'));
    await plays();
    expect([players.length, player().playing]).toEqual([2, false]);
    finger.taps();
    expect(player().playbackRate).toBe(0.25);
  });

  it('forgets a hold whose end never came', async () => {
    const { rerender } = await show(one(true));
    await plays();
    finger.holds();
    await rerender(one(true, 'links-2'));
    await plays();
    pickSpeed('Quarter speed');
    finger.holds();
    finger.letsGo();
    expect(player().playbackRate).toBe(0.25);
  });

  it('keeps the speed they picked, and what a hold plays at, for the next player', async () => {
    const { rerender } = await show(one(true));
    await plays();
    pickSpeed('Quarter speed');
    await rerender(one(true, 'links-2'));
    await plays();
    expect(player().playbackRate).toBe(0.25);
    pickSpeed('Normal speed');
    finger.holds();
    expect(player().playbackRate).toBe(0.25);
    finger.letsGo();
    expect(player().playbackRate).toBe(1);
  });

  it('lets go of its player for a new link, and makes the next one after that', async () => {
    const { rerender } = await show(one(true));
    await plays();
    const most = await mostWhile(() => rerender(one(true, 'links-2')));
    expect([players.length, most]).toEqual([2, 1]);
  });

  it('makes no player for a new link until it is in front again', async () => {
    const { rerender } = await show(one(true));
    await plays();
    reports(STREAM, 6);
    await rerender(one(false));
    expect(alive()).toHaveLength(1);
    await rerender(one(false, 'links-2'));
    expect(alive()).toEqual([]);
    await rerender(one(true, 'links-2'));
    await plays();
    expect([alive().length, player().currentTime]).toEqual([1, 6]);
  });

  it('has names and a rail that a finger goes through while it is not in front', async () => {
    const { rerender } = await show(one(true));
    expect(screen.getByTestId('page-words').contains(screen.getByRole('button', { name: 'Open Blochaus' }))).toBe(true);
    expect(words()).toEqual(SHOWN);
    await rerender(one(false));
    expect(words()).toEqual({ ...SHOWN, pointerEvents: 'none' });
    await rerender(one(true));
    expect(words()).toEqual(SHOWN);
  });

  it('has controls and a line that do nothing while it is not in front', async () => {
    const { rerender } = await show(one(true));
    await plays();
    const speed = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Speed' });
    const touch = () => styleOf(screen.getByTestId('study-controls')).pointerEvents;
    const line = () => screen.getByTestId('scrubber').dataset.disabled;
    expect([speed().disabled, touch(), line()]).toEqual([false, 'box-none', 'false']);
    finger.taps();
    await screen.findByRole('button', { name: 'Forward one frame' });
    await rerender(one(false));
    // What was open closes, and a half of it never comes in with the next swipe.
    expect(has('Forward one frame')).toBe(false);
    expect([speed().disabled, touch(), line()]).toEqual([true, 'none', 'true']);
    // Also for a video that they left slow.
    await rerender(one(true));
    pickSpeed('Half speed');
    expect(has('Forward one frame')).toBe(true);
    await rerender(one(false));
    expect(has('Forward one frame')).toBe(false);
  });
});
