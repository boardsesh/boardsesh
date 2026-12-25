// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Playback } from '../../video-compare/use-deck';
import { useHoldVideo } from '../use-hold-video';

const did: string[] = [];
const deck = {
  pause: () => void did.push('pause'),
  seek: (to: number) => void did.push(`go to ${to}`),
  send: ({ type }: { type: string }) => void did.push(type),
};
const playing = (phase: 'running' | 'paused', ready = true) =>
  ({ deck, ready, view: { phase } }) as unknown as Playback;
const hold = (isHeld: boolean, playback: Playback) =>
  renderHook((props: { isHeld: boolean; playback: Playback }) => useHoldVideo(props.isHeld, props.playback), {
    initialProps: { isHeld, playback },
  });

beforeEach(() => void (did.length = 0));
afterEach(cleanup);

describe('a video that has to wait', () => {
  it('stops, and goes on after', () => {
    const { rerender } = hold(false, playing('running'));
    rerender({ isHeld: true, playback: playing('running') });
    rerender({ isHeld: true, playback: playing('paused') });
    expect(did).toEqual(['pause']);
    rerender({ isHeld: false, playback: playing('paused') });
    expect(did).toEqual(['pause', 'play']);
  });

  it('stays where it is when it stood still already', () => {
    const { rerender } = hold(true, playing('paused'));
    rerender({ isHeld: false, playback: playing('paused') });
    expect(did).toEqual([]);
  });

  it('stays at the moment they went to meanwhile', () => {
    const { rerender, result } = hold(true, playing('running'));
    rerender({ isHeld: true, playback: playing('paused') });
    result.current.goTo(7);
    rerender({ isHeld: false, playback: playing('paused') });
    expect(did).toEqual(['pause', 'pause', 'go to 7']);
  });

  it('is stopped as soon as it starts by itself, and plays if they start it after that', () => {
    const { rerender } = hold(true, playing('paused', false));
    rerender({ isHeld: true, playback: playing('running') });
    expect(did).toEqual(['pause']);
    rerender({ isHeld: true, playback: playing('paused') });
    rerender({ isHeld: true, playback: playing('running') });
    expect(did).toEqual(['pause']);
  });

  it('stays still when they started it meanwhile and stopped it again', () => {
    const { rerender } = hold(true, playing('running'));
    for (const phase of ['paused', 'running', 'paused'] as const) {
      rerender({ isHeld: true, playback: playing(phase) });
    }
    rerender({ isHeld: false, playback: playing('paused') });
    expect(did).toEqual(['pause']);
  });

  it('goes on when what held it is gone altogether', () => {
    const { rerender, unmount } = hold(true, playing('running'));
    rerender({ isHeld: true, playback: playing('paused') });
    unmount();
    expect(did).toEqual(['pause', 'play']);
  });
});
