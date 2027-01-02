// @vitest-environment jsdom
// What the runtime does with a finding when Climb is tapped, and with Switch and Undo.
import { act } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  boardAtB,
  change,
  found,
  goTo,
  hear,
  mine,
  open,
  SCAN_MS,
  secondAtB,
  setUpArrivalRuntimeWorld,
  TO_FIRST_ANSWER_MS,
  wait,
} from './arrival-runtime-driver';
import { actOnArrival, takeArrivalBoard, type ArrivalActed } from '../arrival-actions';
import { getArrivalVisit, getUndoneSwitches, isBoundByArrival, noteExplicitBoardPick } from '../arrival-store';
import { ARRIVAL_UNDO_MAX_MS, clearArrivalUndo, getArrivalUndo } from '../arrival-undo';
import { boards, track, world } from './arrival-runtime-harness';

setUpArrivalRuntimeWorld();

/** What the taps here count. The finding itself has its own tests. */
const events = () =>
  track.mock.calls.filter(([name]) => String(name).startsWith('Gym Arrival') && name !== 'Gym Arrival Found');

async function findBoardAtB() {
  await open();
  hear('222');
  await wait(SCAN_MS + 1_000);
  expect(found()).toMatchObject({ outcome: 'switch', settled: true });
}

/** A tap on Home's Climb. */
async function tapClimb(): Promise<ArrivalActed | null> {
  let acted: ArrivalActed | null = null;
  await act(async () => {
    acted = await actOnArrival('home');
  });
  // React Query tells of the write.
  await change({});
  return acted;
}

describe('a tap on Climb at another gym', () => {
  it('changes the board, offers Undo, and counts it with the kind of evidence only', async () => {
    await findBoardAtB();
    boards.angleOf.mockResolvedValue(25);
    expect(await tapClimb()).toEqual({ kind: 'switched', board: boardAtB });
    expect(boards.set.mock.calls.map(([board]) => board)).toEqual([{ ...boardAtB, angle: 25 }]);
    expect(found()).toBeNull();
    expect(getArrivalUndo()).toMatchObject({ previous: mine, isAutomatic: true });
    expect(isBoundByArrival('me', 'b1')).toBe(true);
    expect(events()).toEqual([['Gym Arrival Auto Switched', { evidence: 'serial' }]]);
  });

  it('marks the board as not their pick before it changes, for what follows or counts it', async () => {
    await findBoardAtB();
    boards.set.mockImplementation(async () => {
      expect(isBoundByArrival('me', 'b1')).toBe(true);
      return false;
    });
    await tapClimb();
    expect(boards.set).toHaveBeenCalledOnce();
    expect(isBoundByArrival('me', 'b1')).toBe(false);
  });

  it('never makes them wait for an answer that is still coming', async () => {
    await open();
    hear('222');
    await wait(TO_FIRST_ANSWER_MS);
    expect(found()).toMatchObject({ outcome: 'switch', settled: false });
    expect(actOnArrival('home')).toBeNull();
    expect(boards.set).not.toHaveBeenCalled();
  });

  it('does it once for two taps', async () => {
    await findBoardAtB();
    await act(async () => {
      const first = actOnArrival('home');
      expect(actOnArrival('home')).toBe(first);
      await first;
    });
    expect(boards.set).toHaveBeenCalledOnce();
  });

  const findTwoAtB = async () => {
    world.lookup.boards = [boardAtB, secondAtB];
    await open();
    hear('222');
    hear('333');
    await wait(SCAN_MS + 1_000);
  };

  it('asks on that screen when several boards fit', async () => {
    await findTwoAtB();
    const asked = found();
    expect(await tapClimb()).toEqual({ kind: 'asked' });
    expect(boards.ask.mock.calls).toEqual([['home', asked]]);
    expect(boards.set).not.toHaveBeenCalled();
    expect(events()).toEqual([['Gym Arrival Asked', { evidence: 'serial' }]]);
  });

  it('goes on without a question, and counts none, when the picker did not open', async () => {
    await findTwoAtB();
    boards.ask.mockReturnValue(false);
    const tappedAt = Date.now();
    expect(await tapClimb()).toEqual({ kind: 'nothing' });
    // At once: the screen is there and says no, as it does without a signal.
    expect(Date.now()).toBe(tappedAt);
    expect(events()).toEqual([]);
    expect(found()).toMatchObject({ outcome: 'ask' });
  });

  it('leaves the board, and the card, when the setting is off', async () => {
    await findBoardAtB();
    await change({ switchesByItself: false });
    expect(actOnArrival('home')).toBeNull();
    expect(found()).toMatchObject({ outcome: 'switch' });
  });

  it('only has a card for another board at their own gym', async () => {
    world.lookup.boards = [secondAtB];
    world.activeBoard = boardAtB;
    world.myBoards = [boardAtB];
    await open();
    hear('333');
    await wait(SCAN_MS + 1_000);
    expect(found()).toMatchObject({ outcome: 'card', settled: true });
    expect(actOnArrival('home')).toBeNull();
  });
});

describe('a climber who may not be moved', () => {
  const busy: [string, Partial<typeof world>][] = [
    ['a session', { sessionId: 'session-1' }],
    ['a session that may still come back', { sessionAuthorityReady: false }],
    ['a board link', { connected: true }],
    ['a board link on its way', { connecting: true }],
    ['a wall held with no link', { virtualWallHeld: true }],
  ];

  it.each(busy)('stays where they are when %s starts right before the write', async (_what, started) => {
    await findBoardAtB();
    let readAngle = (_angle: number): void => {};
    boards.angleOf.mockImplementation(() => new Promise((resolve) => (readAngle = resolve)));
    const acting = actOnArrival('home');
    await change(started);
    await act(async () => readAngle(25));
    expect(await acting).toEqual({ kind: 'nothing' });
    expect(boards.set).not.toHaveBeenCalled();
    expect(getArrivalUndo()).toBeNull();
    expect(events()).toEqual([]);
  });

  it('is asked about once more by the write itself', async () => {
    await findBoardAtB();
    let finishWriting = (): void => {};
    boards.set.mockImplementation(async (_board, isStillAllowed) => {
      await new Promise<void>((resolve) => (finishWriting = resolve));
      return isStillAllowed();
    });
    const acting = actOnArrival('home');
    await wait(0);
    expect(boards.set).toHaveBeenCalledOnce();
    await change({ sessionId: 'session-1' });
    await act(async () => finishWriting());
    expect(await acting).toEqual({ kind: 'nothing' });
    expect(isBoundByArrival('me', 'b1')).toBe(false);
  });

  it('stays on a board picked while the switch was on its way', async () => {
    await findBoardAtB();
    boards.angleOf.mockImplementation(async ({ angle }) => {
      noteExplicitBoardPick(mine);
      world.writeGeneration += 1;
      return angle;
    });
    expect(await tapClimb()).toEqual({ kind: 'nothing' });
    expect(boards.set).not.toHaveBeenCalled();
  });

  it('waits for no write that is already under way', async () => {
    await findBoardAtB();
    world.hasPendingWrite = true;
    expect(await tapClimb()).toEqual({ kind: 'nothing' });
    expect(boards.set).not.toHaveBeenCalled();
  });

  it('keeps the board and the card when the write fails', async () => {
    await findBoardAtB();
    boards.set.mockRejectedValue(new Error('disk full'));
    expect(await tapClimb()).toEqual({ kind: 'nothing' });
    expect(found()).not.toBeNull();
    expect(getArrivalUndo()).toBeNull();
  });
});

describe('Switch on the card', () => {
  const take = async (arrival = found()) => {
    let hasSwitched = false;
    await act(async () => {
      hasSwitched = arrival !== null && (await takeArrivalBoard(arrival, boardAtB));
    });
    await change({});
    return hasSwitched;
  };

  it('works before the finding is settled and with the setting off, and settles the visit', async () => {
    world.switchesByItself = false;
    await open();
    hear('222');
    await wait(TO_FIRST_ANSWER_MS);
    expect(await take()).toBe(true);
    expect(getArrivalUndo()).toMatchObject({ previous: mine, isAutomatic: false });
    expect(getArrivalVisit('me')).toMatchObject({ silencedBy: 'picked' });
    expect(isBoundByArrival('me', 'b1')).toBe(false);
    await wait(SCAN_MS);
    expect(found()).toBeNull();
  });

  it('keeps the board for them like any pick, once Undo is over', async () => {
    await findBoardAtB();
    await take();
    expect(boards.adopt).not.toHaveBeenCalled();
    act(() => clearArrivalUndo());
    expect(boards.adopt.mock.calls).toEqual([[boardAtB]]);
  });

  it('keeps it at once when there was no board to go back to', async () => {
    world.activeBoard = null;
    world.myBoards = [];
    await open();
    hear('222');
    await wait(SCAN_MS + 1_000);
    expect(await take()).toBe(true);
    expect(getArrivalUndo()).toBeNull();
    expect(boards.adopt).toHaveBeenCalledOnce();
  });

  it('puts nobody on a board that was found for the account before', async () => {
    await findBoardAtB();
    const before = found();
    await change({ viewerUserId: 'somebody-else' });
    expect(await take(before)).toBe(false);
    expect(boards.set).not.toHaveBeenCalled();
  });

  it('does nothing once a session has started', async () => {
    await findBoardAtB();
    const arrival = found()!;
    await change({ sessionId: 'session-1' });
    expect(await takeArrivalBoard(arrival, boardAtB)).toBe(false);
    expect(boards.set).not.toHaveBeenCalled();
  });
});

describe('Undo', () => {
  const undo = async () => {
    let isBack = false;
    await act(async () => {
      isBack = await boards.undo();
    });
    await change({});
    return isBack;
  };

  it('puts the board and its angle back, and lets the visit be', async () => {
    const before = { ...mine, angle: 55 };
    world.activeBoard = before;
    await findBoardAtB();
    await tapClimb();
    expect(await undo()).toBe(true);
    expect(boards.set.mock.lastCall?.[0]).toEqual(before);
    expect(getArrivalUndo()).toBeNull();
    expect(getArrivalVisit('me')).toMatchObject({ silencedBy: 'dismissed' });
    expect(getUndoneSwitches('me')).toEqual([{ gymUuid: 'gym-b', boardUuid: 'b1' }]);
    expect(isBoundByArrival('me', 'b1')).toBe(false);
    expect(events().at(-1)).toEqual(['Gym Arrival Undone', { evidence: 'serial', automatic: true }]);
    // They come back to the app at the same gym.
    await goTo('background');
    await wait(60_000);
    await goTo('active');
    await wait(100);
    hear('222');
    await wait(SCAN_MS + 1_000);
    expect(found()).toBeNull();
  });

  it('leaves nothing in Your boards after a tap on Switch', async () => {
    await findBoardAtB();
    const arrival = found()!;
    await act(async () => {
      await takeArrivalBoard(arrival, boardAtB);
    });
    await change({});
    expect(await undo()).toBe(true);
    expect(boards.adopt).not.toHaveBeenCalled();
  });

  it('says so, and the board stays the app’s choice, when the old board can’t be had any more', async () => {
    await findBoardAtB();
    await tapClimb();
    boards.set.mockResolvedValue(false);
    expect(await undo()).toBe(false);
    expect(isBoundByArrival('me', 'b1')).toBe(true);
  });

  it('is gone two minutes after the switch, whatever covered it', async () => {
    await findBoardAtB();
    await tapClimb();
    expect(boards.adopt).not.toHaveBeenCalled();
    await wait(ARRIVAL_UNDO_MAX_MS);
    expect(getArrivalUndo()).toBeNull();
    // The app's own switch is never followed for them.
    expect(boards.adopt).not.toHaveBeenCalled();
  });

  it('is gone once they pick the same board themselves', async () => {
    await findBoardAtB();
    await tapClimb();
    act(() => noteExplicitBoardPick(boardAtB));
    expect(getArrivalUndo()).toBeNull();
    expect(isBoundByArrival('me', 'b1')).toBe(false);
  });

  it.each([
    ['a session starts', { sessionId: 'session-1' }],
    ['a board link is on its way', { connecting: true }],
    ['they are on another board', { activeBoard: secondAtB }],
  ])('is gone once %s', async (_what, next) => {
    await findBoardAtB();
    await tapClimb();
    expect(getArrivalUndo()).not.toBeNull();
    await change(next);
    expect(getArrivalUndo()).toBeNull();
    expect(await undo()).toBe(false);
    expect(boards.set).toHaveBeenCalledOnce();
  });
});
