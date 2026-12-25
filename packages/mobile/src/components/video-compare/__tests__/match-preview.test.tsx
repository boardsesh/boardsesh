// @vitest-environment jsdom
import { MOVES, spots, start } from './line-up-harness';
import { act } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { newest, players, reports } from './fake-video';

const playing = () => players.map((player) => player.playing);
function preview(a = 7, b = 7.5) {
  const step = start(MOVES);
  step.open();
  step.stopOn(a, b);
  const toggle = () => act(() => step.lineUp().togglePlay());
  toggle();
  return { ...step, toggle };
}

describe('playing the match', () => {
  it('goes through it at half speed, from a second before it to a second after', () => {
    const { land, lineUp } = preview();
    expect(lineUp().isPlaying).toBe(true);
    expect(spots()).toEqual([6, 6.5]);
    land();
    expect(playing()).toEqual([true, true]);
    expect(players.map(({ playbackRate }) => playbackRate)).toEqual([0.5, 0.5]);
    reports('mine.mov', 7.5, 8.02);
    reports('theirs.mp4', 8, 8.52);
    expect(spots()).toEqual([6, 6.5]);
  });

  it('goes on at another speed from the start, through more of the video when that is faster', () => {
    const { land, lineUp, toggle } = preview();
    land();
    reports('mine.mov', 7.4);
    act(() => lineUp().setSpeed(2));
    expect(lineUp()).toMatchObject({ isPlaying: true, speed: 2, at: { a: 7, b: 7.5 } });
    expect(spots()).toEqual([3, 3.5]);
    land();
    expect(players.map(({ playbackRate }) => playbackRate)).toEqual([2, 2]);
    toggle();
    expect(spots()).toEqual([7, 7.5]);
  });

  it('keeps a speed that was picked while it stood still, and leaves the players alone', () => {
    const { land, lineUp, toggle, stopOn } = preview();
    toggle();
    act(() => lineUp().setSpeed(0.25));
    expect([lineUp().isPlaying, ...playing()]).toEqual([false, false, false]);
    expect(spots()).toEqual([7, 7.5]);
    stopOn(8, 8.5);
    toggle();
    expect(spots()).toEqual([7, 7.5]);
    land();
    expect(players.map(({ playbackRate }) => playbackRate)).toEqual([0.25, 0.25]);
  });

  it('starts where the first video does for a match in the first second', () => {
    preview(0.4, 0.6);
    expect(spots()).toEqual([0, expect.closeTo(0.2)]);
  });

  it('puts both back on the match on a second tap, and changes nothing', () => {
    const { land, lineUp, toggle, result } = preview();
    land();
    reports('mine.mov', 7.8);
    toggle();
    expect(playing()).toEqual([false, false]);
    expect(spots()).toEqual([7, 7.5]);
    expect(lineUp()).toMatchObject({ isPlaying: false, at: { a: 7, b: 7.5 }, keep: true, number: null });
    expect(result.current.moves).toEqual(MOVES);
  });

  it('makes way for a finger on one strip, with the other video back on the match', () => {
    const { land, lineUp } = preview();
    land();
    act(() => lineUp().onHold.a(true));
    expect(lineUp().isPlaying).toBe(false);
    expect(playing()).toEqual([false, false]);
    expect(newest('mine.mov').scrubbingModeOptions.scrubbingModeEnabled).toBe(true);
    act(() => lineUp().seek.a(7.2));
    expect(spots()).toEqual([7.2, 7.5]);
  });

  it('lets a player go before it has to play', () => {
    const { lineUp, toggle } = preview();
    toggle();
    // A strip that still coasts.
    act(() => lineUp().onHold.a(true));
    toggle();
    expect(newest('mine.mov').scrubbingModeOptions.scrubbingModeEnabled).toBe(false);
    expect(lineUp()).toMatchObject({ isPlaying: true, isHeld: false });
  });

  it.each([
    ['an arrow', (step: ReturnType<typeof preview>) => step.lineUp().seek.b(7.6), [7, 7.6]],
    ['the scrubber', (step: ReturnType<typeof preview>) => step.lineUp().seekBoth(0), [0, 0]],
    ['a number', (step: ReturnType<typeof preview>) => step.lineUp().goToMove(0), [5, 5]],
    ['lining up', (step: ReturnType<typeof preview>) => step.lineUp().save(), [7, 7.5]],
  ])('stops for %s', (_what, tap, to) => {
    const step = preview();
    step.land();
    act(() => tap(step));
    expect(step.lineUp().isPlaying).toBe(false);
    expect(playing()).toEqual([false, false]);
    expect(spots()).toEqual(to);
  });

  it('stops for good when the phone stops a video', () => {
    vi.useFakeTimers();
    const { land, lineUp } = preview();
    land();
    act(() => {
      newest('mine.mov').playing = false;
      newest('mine.mov').emit('playingChange');
      vi.advanceTimersByTime(1000);
    });
    vi.useRealTimers();
    expect(lineUp().isPlaying).toBe(false);
    expect(playing()).toEqual([false, false]);
    expect(spots()).toEqual([7, 7.5]);
  });

  it("plays on from the match at the climber's own speed on Done", () => {
    const { land, lineUp, result } = preview();
    land();
    act(() => lineUp().finish());
    expect(spots()).toEqual([7, 7.5]);
    land();
    expect(result.current.synced.view).toMatchObject({ phase: 'running', rate: 1 });
    expect(players.map(({ playbackRate }) => playbackRate)).toEqual([1, 1]);
  });

  it('gives a loop back on Close', () => {
    const { result, go, open, land, lineUp } = start(MOVES);
    go(7);
    act(() => result.current.synced.deck.toggleLoop());
    const { loop } = result.current.synced.view;
    expect(loop).toEqual([5, 10]);
    open();
    act(() => lineUp().togglePlay());
    land();
    act(() => lineUp().close());
    land();
    expect(result.current.synced.view).toMatchObject({ phase: 'paused', loop });
    expect(result.current.synced.deck.playhead).toBe(7);
  });
});
