import { describe, expect, it, vi } from 'vitest';
import {
  CARD_HEARTBEAT_MS,
  CARD_HUNG_MS,
  CARD_STALL_MS,
  cardActionOf,
  haltedState,
  movesByItself,
  type TaskState,
} from '../index';

describe('what the background policy goes by', () => {
  it('says what each reason to stop makes of a task', () => {
    expect(haltedState('system')).toEqual({ is: 'paused', by: 'system' });
    expect(haltedState('heat')).toEqual({ is: 'paused', by: 'heat' });
    expect(haltedState('user')).toEqual({ is: 'paused', by: 'user' });
    expect(haltedState('network')).toEqual({ is: 'waiting', reason: 'signal' });
  });

  it.each<[TaskState, boolean]>([
    [{ is: 'queued' }, true],
    [{ is: 'running' }, true],
    [{ is: 'waiting', reason: 'signal' }, true],
    [{ is: 'waiting', reason: 'server' }, true],
    [{ is: 'waiting', reason: 'ahead-in-line', ahead: 3 }, true],
    [{ is: 'waiting', reason: 'wifi' }, false],
    [{ is: 'waiting', reason: 'climber-answer' }, false],
    [{ is: 'waiting', reason: 'storage' }, false],
    [{ is: 'waiting', reason: 'app-open' }, false],
    [{ is: 'paused', by: 'heat' }, false],
    [{ is: 'stopped' }, false],
    [{ is: 'done' }, false],
  ])('keeps the app running only for what moves by itself: %o', (state, moves) => {
    expect(movesByItself(state)).toBe(moves);
  });

  it('offers Pause where the task has one, Stop where that loses nothing, and nothing else', () => {
    const [pause, stop] = [vi.fn(), vi.fn()];
    const can = { canPause: true, canStop: true, confirmStop: false };
    expect(cardActionOf(can, { pause, stop })).toBe('pause');
    // Said, but the engine has no such function.
    expect(cardActionOf(can, { stop })).toBe('stop');
    expect(cardActionOf({ ...can, canPause: false }, { stop })).toBe('stop');
    expect(cardActionOf({ ...can, canPause: false, confirmStop: true }, { stop })).toBeNull();
    expect(cardActionOf({ ...can, canPause: false }, {})).toBeNull();
  });

  it('gives a sign of life well inside the ten minutes Android waits, and no more often than a task can stall', () => {
    expect(CARD_HEARTBEAT_MS * 5).toBeLessThan(10 * 60_000);
    expect(CARD_HEARTBEAT_MS).toBeGreaterThanOrEqual(CARD_STALL_MS);
    // One slow part is no hang.
    expect(CARD_HUNG_MS).toBeGreaterThan(2 * CARD_HEARTBEAT_MS);
  });
});
