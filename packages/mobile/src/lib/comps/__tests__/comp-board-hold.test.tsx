// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { CompWallGate } from '../../../components/play-drawer/wall-control-comp';

// The store every lighting path reads (slice 7 of #8916): one answer per board,
// published by the comp runtime; a board other than the active one is watched
// while someone asks for it; Put on {board} waits for the board it moved to.

const sheet = vi.hoisted(() => vi.fn());
vi.mock('../comp-sheet-store', () => ({ requestCompSheet: sheet }));

import {
  getCompBoardHold,
  getCompBoardRelease,
  holdBoardForComp,
  holdBoardForCompOnArrival,
  publishCompBoardHold,
  resetCompBoardHoldStore,
  setCompBoardHoldContext,
  useCompBoardHold,
  useWatchedCompBoards,
  waitForCompBoardHold,
} from '../comp-board-hold';

const BOARD_A = 'board-a';
const BOARD_B = 'board-b';
const gateOn = (boardUuid: string): CompWallGate => ({ compUuid: 'comp-1', gymUuid: 'gym-1', boardUuid });

beforeEach(() => {
  resetCompBoardHoldStore();
  sheet.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('comp-board-hold', () => {
  it('holds nothing until the runtime says the flag is on', () => {
    publishCompBoardHold(BOARD_A, { gate: gateOn(BOARD_A), settled: true, fresh: true });
    expect(getCompBoardHold(BOARD_A)).toBeNull();
    expect(holdBoardForComp(BOARD_A)).toBe(false);
    expect(sheet).not.toHaveBeenCalled();
  });

  it('reads the active board by default and opens the Comp sheet for a held one', () => {
    setCompBoardHoldContext({ flagEnabled: true, activeBoardUuid: BOARD_A });
    publishCompBoardHold(BOARD_A, { gate: gateOn(BOARD_A), settled: true, fresh: true });
    expect(getCompBoardHold()).toEqual(gateOn(BOARD_A));
    expect(holdBoardForComp()).toBe(true);
    expect(sheet).toHaveBeenCalledTimes(1);
    expect(holdBoardForComp(BOARD_B)).toBe(false);
    expect(sheet).toHaveBeenCalledTimes(1);
  });

  it('turning the flag off forgets every answer', () => {
    setCompBoardHoldContext({ flagEnabled: true, activeBoardUuid: BOARD_A });
    publishCompBoardHold(BOARD_A, { gate: gateOn(BOARD_A), settled: true, fresh: true });
    setCompBoardHoldContext({ flagEnabled: false, activeBoardUuid: BOARD_A });
    setCompBoardHoldContext({ flagEnabled: true, activeBoardUuid: BOARD_A });
    expect(getCompBoardHold()).toBeNull();
  });

  it('watches the active board, and another board only while someone asks for it', () => {
    setCompBoardHoldContext({ flagEnabled: true, activeBoardUuid: BOARD_A });
    const watched = renderHook(() => useWatchedCompBoards());
    expect(watched.result.current).toEqual([BOARD_A]);
    const asker = renderHook(() => useCompBoardHold(BOARD_B));
    expect(watched.result.current).toEqual([BOARD_A, BOARD_B]);
    act(() => publishCompBoardHold(BOARD_B, { gate: gateOn(BOARD_B), settled: true, fresh: true }));
    expect(asker.result.current).toEqual(gateOn(BOARD_B));
    asker.unmount();
    expect(watched.result.current).toEqual([BOARD_A]);
  });

  it("the wall button aimed at a crewmate's board reads that board, not the active one", () => {
    setCompBoardHoldContext({ flagEnabled: true, activeBoardUuid: BOARD_A });
    publishCompBoardHold(BOARD_A, { gate: gateOn(BOARD_A), settled: true, fresh: true });
    publishCompBoardHold(BOARD_B, { gate: null, settled: true, fresh: true });
    expect(renderHook(() => useCompBoardHold(BOARD_B)).result.current).toBeNull();
    expect(renderHook(() => useCompBoardHold(null)).result.current).toBeNull();
    expect(renderHook(() => useCompBoardHold()).result.current).toEqual(gateOn(BOARD_A));
  });

  it('keeps the stored answer when a republish changes nothing, so readers do not re-render', () => {
    setCompBoardHoldContext({ flagEnabled: true, activeBoardUuid: BOARD_A });
    publishCompBoardHold(BOARD_A, { gate: gateOn(BOARD_A), settled: true, fresh: true });
    const first = getCompBoardHold();
    publishCompBoardHold(BOARD_A, { gate: gateOn(BOARD_A), settled: true, fresh: true });
    expect(getCompBoardHold()).toBe(first);
  });
});

describe('letting go of a link: only on an answer that can be trusted', () => {
  beforeEach(() => setCompBoardHoldContext({ flagEnabled: true, activeBoardUuid: BOARD_A }));

  it('takes a settled answer on a fresh snapshot', () => {
    publishCompBoardHold(BOARD_A, { gate: gateOn(BOARD_A), settled: true, fresh: true });
    expect(getCompBoardRelease(BOARD_A)).toEqual(gateOn(BOARD_A));
  });

  it('ignores an answer still settling, while the paths themselves already hold', () => {
    publishCompBoardHold(BOARD_A, { gate: gateOn(BOARD_A), settled: false, fresh: true });
    expect(getCompBoardRelease(BOARD_A)).toBeNull();
    expect(getCompBoardHold(BOARD_A)).toEqual(gateOn(BOARD_A));
  });

  it('ignores a snapshot from before the stream last reopened', () => {
    publishCompBoardHold(BOARD_A, { gate: gateOn(BOARD_A), settled: true, fresh: false });
    expect(getCompBoardRelease(BOARD_A)).toBeNull();
  });

  it('republishes when only freshness changes', () => {
    publishCompBoardHold(BOARD_A, { gate: gateOn(BOARD_A), settled: true, fresh: false });
    publishCompBoardHold(BOARD_A, { gate: gateOn(BOARD_A), settled: true, fresh: true });
    expect(getCompBoardRelease(BOARD_A)).toEqual(gateOn(BOARD_A));
  });

  it('never assumes the active board: no board named, nothing let go', () => {
    publishCompBoardHold(BOARD_A, { gate: gateOn(BOARD_A), settled: true, fresh: true });
    expect(getCompBoardRelease(null)).toBeNull();
    expect(getCompBoardRelease(BOARD_B)).toBeNull();
  });

  it('lets nothing go with the flag off', () => {
    publishCompBoardHold(BOARD_A, { gate: gateOn(BOARD_A), settled: true, fresh: true });
    setCompBoardHoldContext({ flagEnabled: false, activeBoardUuid: BOARD_A });
    expect(getCompBoardRelease(BOARD_A)).toBeNull();
  });
});

describe('Put on {board}: waiting for the board it moved to', () => {
  it('answers at once with the flag off', async () => {
    await expect(waitForCompBoardHold(BOARD_B)).resolves.toBeNull();
  });

  it('waits for a settled answer, then holds a comp board (A free, B held)', async () => {
    setCompBoardHoldContext({ flagEnabled: true, activeBoardUuid: BOARD_A });
    publishCompBoardHold(BOARD_A, { gate: null, settled: true, fresh: true });
    const arrival = holdBoardForCompOnArrival(BOARD_B);
    publishCompBoardHold(BOARD_B, { gate: null, settled: false, fresh: true });
    publishCompBoardHold(BOARD_B, { gate: gateOn(BOARD_B), settled: true, fresh: true });
    await expect(arrival).resolves.toBe(true);
    expect(sheet).toHaveBeenCalledTimes(1);
  });

  it('a free board is free even when the board left behind is held (A held, B free)', async () => {
    setCompBoardHoldContext({ flagEnabled: true, activeBoardUuid: BOARD_A });
    publishCompBoardHold(BOARD_A, { gate: gateOn(BOARD_A), settled: true, fresh: true });
    publishCompBoardHold(BOARD_B, { gate: null, settled: true, fresh: true });
    await expect(holdBoardForCompOnArrival(BOARD_B)).resolves.toBe(false);
    expect(sheet).not.toHaveBeenCalled();
  });

  it('gives up after the wait and fails open; the board stays watched meanwhile', async () => {
    vi.useFakeTimers();
    setCompBoardHoldContext({ flagEnabled: true, activeBoardUuid: BOARD_A });
    const watched = renderHook(() => useWatchedCompBoards());
    let arrival: Promise<unknown> = Promise.resolve();
    act(() => {
      arrival = waitForCompBoardHold(BOARD_B, 500);
    });
    expect(watched.result.current).toContain(BOARD_B);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    await expect(arrival).resolves.toBeNull();
    expect(watched.result.current).toEqual([BOARD_A]);
  });
});
