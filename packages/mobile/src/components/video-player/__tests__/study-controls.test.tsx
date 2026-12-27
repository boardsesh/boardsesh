// @vitest-environment jsdom
import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from './fake-app';
import { finger } from './fake-gestures';
import { has, player, plays, press, SHOWN, startOver, STREAM, watch, words } from './watching';
import { setSetting } from '../../../settings';
import { reports } from '../../video-compare/__tests__/fake-video';
import { styleOf } from '../../video-post/__tests__/fake-native';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  startOver();
  setSetting('videoAllSpeeds', false);
  setSetting('videoDragHintSeen', true);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
/** What there is at the bottom. */
const row = () => ({ button: has('Speed'), speeds: has('Half speed'), tools: has('Forward one frame') });
const CLOSED = { button: true, speeds: false, tools: false };
const OPEN = { button: false, speeds: true, tools: true };
const controls = () => {
  const { opacity, pointerEvents } = styleOf(screen.getByTestId('study-controls'));
  return { opacity, pointerEvents };
};
const AWAY = { opacity: 0, pointerEvents: 'none' };
const line = () => {
  const { look, times } = screen.getByTestId('scrubber').dataset;
  return { look, times };
};
const start = async () => {
  await watch();
  await plays();
};

describe('the button with the speed on it', () => {
  it('opens the row while the video plays on, and the row folds 3 seconds after the last touch', async () => {
    await start();
    expect(row()).toEqual(CLOSED);
    press('Speed');
    expect([row(), player().playing, player().playbackRate]).toEqual([OPEN, true, 1]);
    await pass(2_000);
    press('Loop this part');
    await pass(2_900);
    expect(row()).toEqual(OPEN);
    await pass(200);
    expect(row()).toEqual(CLOSED);
  });

  it('says 2× on white, so that nobody forgets it', async () => {
    await start();
    const look = () => {
      const button = screen.getByRole('button', { name: 'Speed' });
      return [button.textContent, button.dataset.value, styleOf(button).backgroundColor === '#FFFFFF'];
    };
    expect(look()).toEqual(['1×', 'Normal speed', false]);
    press('Speed');
    press('Double speed');
    await pass(3_100);
    expect([look(), player().playbackRate]).toEqual([['2×', 'Double speed', true], 2]);
  });
});

describe('the row', () => {
  it('comes 350 ms after a pause, so the first half of a like brings nothing', async () => {
    await start();
    finger.taps();
    await pass(300);
    expect([row(), line()]).toEqual([CLOSED, { look: 'thin', times: 'false' }]);
    await pass(100);
    expect([row(), line()]).toEqual([OPEN, { look: 'big', times: 'true' }]);
    // The names stay for as long as nothing moves.
    expect(words()).toEqual(SHOWN);
    await pass(10_000);
    expect(row()).toEqual(OPEN);
    finger.taps();
    await pass(400);
    expect([row(), line()]).toEqual([CLOSED, { look: 'thin', times: 'false' }]);
  });

  it('stands still through a like of a paused video, and so does the line', async () => {
    await start();
    finger.taps();
    await pass(400);
    finger.taps();
    const still = [OPEN, { look: 'big', times: 'true' }];
    expect([player().playing, row(), line()]).toEqual([true, ...still]);
    await pass(200);
    expect([row(), line()]).toEqual(still);
    finger.tapsAgain(200);
    expect([player().playing, row(), line()]).toEqual([false, ...still]);
    // Neither the end of the first tap nor of the second takes it away.
    await pass(300);
    expect([row(), line()]).toEqual(still);
    await pass(5_000);
    expect([row(), line()]).toEqual(still);
  });

  it('is there for as long as the video is slow, and folds a moment after it is not', async () => {
    await start();
    press('Speed');
    press('Half speed');
    await pass(10_000);
    expect([row(), line().look]).toEqual([OPEN, 'big']);
    press('Normal speed');
    await pass(2_900);
    expect(row()).toEqual(OPEN);
    await pass(200);
    expect(row()).toEqual(CLOSED);
  });

  it('stays open for a screen reader, with a button to play first in it, and never goes away', async () => {
    app.screenReader = true;
    await start();
    await pass(10_000);
    const buttons = [...screen.getByTestId('study-controls').querySelectorAll('button')];
    expect(buttons.slice(0, 2).map((each) => each.getAttribute('aria-label'))).toEqual(['Pause', 'Back one frame']);
    press('Pause');
    expect([has('Play'), player().playing]).toEqual([true, false]);
    finger.startsToDrag();
    expect([controls().opacity, words(), has('Close')]).toEqual([1, SHOWN, true]);
  });
});

describe('all speeds at all times, from Settings', () => {
  it('has them at 1× as well, and the rest of the row still only for a pause or slow motion', async () => {
    setSetting('videoAllSpeeds', true);
    await start();
    const onlySpeeds = { button: false, speeds: true, tools: false };
    expect(row()).toEqual(onlySpeeds);
    press('Double speed');
    expect(row()).toEqual(onlySpeeds);
    press('Half speed');
    expect(row()).toEqual(OPEN);
    press('Normal speed');
    await pass(2_900);
    expect(row()).toEqual(OPEN);
    await pass(200);
    expect(row()).toEqual(onlySpeeds);
    press('Double speed');
    expect(row()).toEqual(onlySpeeds);
    finger.taps();
    await pass(400);
    expect(row()).toEqual(OPEN);
  });
});

describe('under a finger', () => {
  it('there is only footage and the line, while it drags', async () => {
    await start();
    reports(STREAM, 5);
    const top = () => styleOf(screen.getByText('Close').parentElement).opacity;
    expect([controls().opacity, top(), line().look]).toEqual([1, 1, 'thin']);
    finger.startsToDrag();
    expect([controls(), top(), words(), line()]).toEqual([AWAY, 0, AWAY, { look: 'held', times: 'false' }]);
    // What fades does not turn into something else while it does.
    await pass(1_000);
    expect(row()).toEqual(CLOSED);
    finger.endsDrag(0);
    expect([controls().opacity, top(), line().look]).toEqual([1, 1, 'thin']);
  });

  it('there is also how slow it is, while it holds', async () => {
    await start();
    finger.holds();
    expect(screen.getByTestId('hold-pill').textContent).toBe('½× · hold');
    // Under the row of ✕, which starts at 51.
    expect(styleOf(screen.getByTestId('hold-pill').parentElement).top).toBe(51 + 44 + 8);
    expect([controls(), row(), line().look]).toEqual([AWAY, CLOSED, 'thin']);
    finger.letsGo();
    expect([screen.queryByTestId('hold-pill'), controls().opacity, row()]).toEqual([null, 1, CLOSED]);
  });

  it('is felt when it takes the video', async () => {
    await start();
    const before = app.haptics;
    finger.startsToDrag();
    expect(app.haptics).toBe(before + 1);
  });
});

describe('what a drag does', () => {
  const hint = () => screen.queryByTestId('drag-hint')?.textContent ?? null;
  const WORDS = 'Drag sideways to move through the video';
  beforeEach(() => setSetting('videoDragHintSeen', false));

  it('is said at the first pause, and never again after a drag', async () => {
    await start();
    expect(hint()).toBeNull();
    finger.taps();
    expect(hint()).toBeNull();
    await pass(400);
    expect(hint()).toBe(WORDS);
    // A finger on the words is on the video.
    expect(styleOf(screen.getByTestId('drag-hint')).pointerEvents).toBe('none');
    finger.startsToDrag();
    expect(hint()).toBeNull();
    finger.endsDrag(0);
    await pass(400);
    expect(hint()).toBeNull();
    cleanup();
    await start();
    finger.taps();
    await pass(400);
    expect(hint()).toBeNull();
  });

  it('is said during one pause only', async () => {
    await start();
    finger.taps();
    await pass(400);
    finger.taps();
    await pass(400);
    finger.taps();
    await pass(400);
    expect(hint()).toBeNull();
  });

  it('is not said to somebody who has found it already', async () => {
    await start();
    finger.startsToDrag();
    finger.endsDrag(0);
    finger.taps();
    await pass(400);
    expect(hint()).toBeNull();
  });

  it('is not said with a screen reader, which has another way', async () => {
    app.screenReader = true;
    await start();
    finger.taps();
    await pass(400);
    expect(hint()).toBeNull();
  });
});
