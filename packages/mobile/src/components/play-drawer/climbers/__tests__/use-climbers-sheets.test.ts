// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';

const analytics = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock('../../../../lib/analytics', () => ({ track: analytics.track }));
const credentials = vi.hoisted(() => ({ generation: 0 }));
vi.mock('../../../../lib/privacy/privacy-cache', () => ({
  getCredentialGeneration: () => credentials.generation,
  subscribeToCredentialChanges: () => () => {},
}));

import { useClimbersSheets } from '../use-climbers-sheets';
import { serverLog } from './helpers/climb-logs-server';

const climb = { uuid: 'climb-1', name: 'Guessing Games' } as Climb;
const nextClimb = { uuid: 'climb-2', name: 'Next' } as Climb;
const noAction = () => {};
const leaveClimb = () => {};

function renderSheets() {
  return renderHook(
    ({ displayedClimb, angle = 40 }: { displayedClimb: Climb | null; angle?: number }) =>
      useClimbersSheets({
        displayedClimb,
        boardConfig: { boardName: 'kilter', angle },
        onOpenProfile: noAction,
        onSignIn: noAction,
        leaveClimb,
      }),
    { initialProps: { displayedClimb: climb } as { displayedClimb: Climb | null; angle?: number } },
  );
}

beforeEach(() => analytics.track.mockReset());

describe('useClimbersSheets', () => {
  it('opens the list, and drops it when the player moves to another climb and back', () => {
    const { result, rerender } = renderSheets();
    act(() => result.current.cardActions.onSeeAll());
    expect(result.current).toMatchObject({ everyoneOpen: true, hasOpenSheet: true });
    rerender({ displayedClimb: nextClimb });
    expect(result.current.everyoneOpen).toBe(false);
    rerender({ displayedClimb: climb });
    expect(result.current.everyoneOpen).toBe(false);
  });

  it('closes the list and thread on account changes and accepts taps from the new account only', () => {
    const { result, rerender } = renderSheets();
    const previous = result.current.cardActions;
    act(() => {
      previous.onSeeAll();
      previous.onOpenThread(serverLog('Mika'), 'card', 'climb-1');
    });
    expect(result.current.everyoneOpen).toBe(true);
    expect(result.current.thread).not.toBeNull();

    credentials.generation++;
    rerender({ displayedClimb: climb });
    act(() => previous.onSeeAll());
    expect(result.current).toMatchObject({ everyoneOpen: false, thread: null, hasOpenSheet: false });
    act(() => result.current.cardActions.onSeeAll());
    expect(result.current.everyoneOpen).toBe(true);
    act(() => result.current.closeEveryone());
    expect(result.current.everyoneOpen).toBe(false);
  });

  it('keeps the angle a thread was opened at, and drops the thread with its climb', () => {
    const { result, rerender } = renderSheets();
    act(() => result.current.cardActions.onOpenThread(serverLog('Mika'), 'card', 'climb-1'));
    rerender({ displayedClimb: climb, angle: 45 });
    expect(result.current.thread).toMatchObject({ log: { uuid: 'log-Mika' }, angle: 40 });
    expect(result.current.hasOpenSheet).toBe(true);
    rerender({ displayedClimb: nextClimb });
    expect(result.current.thread).toBeNull();
    expect(result.current.hasOpenSheet).toBe(false);
  });

  it('hands on the way out of the player, for the videos below the card', () => {
    expect(renderSheets().result.current.cardActions.leaveClimb).toBe(leaveClimb);
  });

  it('ignores a tap on a log from the climb that just left the screen', () => {
    const { result, rerender } = renderSheets();
    rerender({ displayedClimb: nextClimb });
    act(() => result.current.cardActions.onOpenThread(serverLog('Mika'), 'card', 'climb-1'));
    expect(result.current.thread).toBeNull();
    expect(analytics.track).not.toHaveBeenCalled();
  });

  it('opens a log saved under a climb that was merged into this one', () => {
    const { result } = renderSheets();
    const merged = serverLog('Mika', { climbUuid: 'climb-before-the-merge' });
    act(() => result.current.cardActions.onOpenThread(merged, 'card', 'climb-1'));
    expect(result.current.thread).toMatchObject({ log: { uuid: 'log-Mika' }, climb: { uuid: 'climb-1' } });
  });

  it('says where a thread was opened from and whether the log has a note, and nothing else', () => {
    const { result } = renderSheets();
    act(() => result.current.cardActions.onOpenThread(serverLog('Mika', { comment: 'Heel hook.' }), 'card', 'climb-1'));
    act(() => result.current.ownLogActions.onOpenThread(serverLog('me'), 'climb-1'));
    expect(analytics.track.mock.calls).toEqual([
      ['Climb Log Thread Opened', { surface: 'card', hasNote: true }],
      ['Climb Log Thread Opened', { surface: 'own_log', hasNote: false }],
    ]);
  });
});
