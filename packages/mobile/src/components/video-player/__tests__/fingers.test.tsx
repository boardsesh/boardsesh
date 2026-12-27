// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { finger } from './fake-gestures';
import { AWAY, pickSpeed, player, plays, press, SHOWN, startOver, STREAM, watch, words } from './watching';
import { reports } from '../../video-compare/__tests__/fake-video';
import { styleOf } from '../../video-post/__tests__/fake-native';

beforeEach(startOver);
afterEach(cleanup);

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
    pickSpeed('Quarter speed');
    pickSpeed('Normal speed');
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
    finger.taps();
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

  it.each(['the footage', 'the line'])('forgets a drag on %s that the phone took away', async (where) => {
    await watch();
    await plays();
    if (where === 'the line') {
      press('grab the line');
      press('lose the line');
    } else {
      finger.startsToDrag();
      finger.losesDrag(0);
    }
    // Nobody let go, so it doesn't play on.
    expect([player().playing, words()]).toEqual([false, AWAY]);
    finger.taps();
    finger.holds();
    expect([player().playbackRate, player().playing]).toEqual([0.5, true]);
    finger.letsGo();
    expect([player().playbackRate, player().playing, words()]).toEqual([1, true, SHOWN]);
  });

  it('drags and nothing else when a second finger holds', async () => {
    await watch();
    await plays();
    press('grab the line');
    finger.holds();
    expect(player().playing).toBe(false);
    finger.letsGo();
    expect(player().playing).toBe(false);
    press('let go of the line');
    expect([player().playbackRate, player().playing]).toEqual([1, true]);
  });

  it.each([
    ['first', true],
    ['last', true],
    ['first', false],
  ])('goes on as it was before two fingers, with the drag ending %s and running: %s', async (dragEnds, ran) => {
    await watch();
    await plays();
    if (!ran) {
      finger.taps();
    }
    finger.holds();
    press('grab the line');
    expect(player().playing).toBe(false);
    if (dragEnds === 'first') {
      press('let go of the line');
      finger.letsGo();
    } else {
      finger.letsGo();
      press('let go of the line');
    }
    expect(player().playing).toBe(ran);
    if (!ran) {
      finger.taps();
    }
    expect(player().playbackRate).toBe(1);
  });

  it('leaves a drag up or down, and the edges of the screen, to others', async () => {
    await watch();
    await plays();
    const drag = finger.settings('pan');
    expect([drag.get('failOffsetY'), drag.get('hitSlop')]).toEqual([[-10, 10], { left: -24, right: -24 }]);
  });
});
