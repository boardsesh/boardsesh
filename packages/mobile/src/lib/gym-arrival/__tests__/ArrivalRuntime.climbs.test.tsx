// @vitest-environment jsdom
// Opening Climbs by any way but Home's Climb: the tab, a rail, a link, starting there.
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  boardAtB,
  change,
  found,
  goTo,
  hear,
  open,
  SCAN_MS,
  secondAtB,
  setUpArrivalRuntimeWorld,
  showScreen,
  TO_FIRST_ANSWER_MS,
  wait,
} from './arrival-runtime-driver';
import { ASKER_WAIT_MS } from '../arrival-actions';
import { beginClimbsVisit, isClimbsTouched, noteClimbsTouched } from '../arrival-climbs-visit';
import { ARRIVAL_MAX_AGE_MS } from '../arrival-store';
import { boards, world } from './arrival-runtime-harness';

setUpArrivalRuntimeWorld();
beforeEach(() => beginClimbsVisit());

const HOME = ['(tabs)', 'home'];
const CLIMBS = ['(tabs)', 'climbs'];
const visit = (segments: readonly string[]) => change({ segments });
const written = () => boards.set.mock.calls.map(([board]) => board.uuid);

async function listen(...serials: string[]) {
  serials.forEach(hear);
  await wait(SCAN_MS + 1_000);
}

describe('a finding that was ready', () => {
  it('switches as Climbs opens, and not before', async () => {
    world.segments = HOME;
    await open();
    await listen('222');
    expect(written()).toEqual([]);
    await visit(CLIMBS);
    expect(written()).toEqual(['b1']);
  });

  describe('when several boards fit', () => {
    let leaveClimbs: () => void;
    beforeEach(async () => {
      // Climbs itself comes to the front a moment after the route says so.
      leaveClimbs = showScreen('climbs');
      leaveClimbs();
      world.segments = HOME;
      world.lookup.boards = [boardAtB, secondAtB];
      await open();
      await listen('222', '333');
      await visit(CLIMBS);
      expect(boards.ask).not.toHaveBeenCalled();
    });
    afterEach(() => leaveClimbs());
    const comeToTheFront = async () => {
      leaveClimbs = showScreen('climbs');
      await wait(0);
    };

    it('asks on Climbs, once that is in front', async () => {
      await comeToTheFront();
      expect(boards.ask.mock.calls).toEqual([['climbs', found()]]);
      await wait(ASKER_WAIT_MS);
      expect(boards.ask).toHaveBeenCalledOnce();
      expect(isClimbsTouched()).toBe(false);
    });

    it('asks nothing when a session started in that moment', async () => {
      await change({ sessionId: 'session-1' });
      await comeToTheFront();
      expect(boards.ask).not.toHaveBeenCalled();
    });

    it('leaves it to the card when Climbs is not in front in time', async () => {
      await wait(ASKER_WAIT_MS);
      await comeToTheFront();
      expect(boards.ask).not.toHaveBeenCalled();
      expect(isClimbsTouched()).toBe(true);
      expect(found()).toMatchObject({ outcome: 'ask' });
    });
  });

  it('leaves a climb link and a page inside Climbs alone, and the list they go back to', async () => {
    world.segments = HOME;
    await open();
    await listen('222');
    await visit([...CLIMBS, '[climbUuid]']);
    await visit(CLIMBS);
    expect(written()).toEqual([]);
    expect(isClimbsTouched()).toBe(true);
    // Leaving for another tab and coming back is a new visit.
    await visit(HOME);
    await visit(CLIMBS);
    expect(written()).toEqual(['b1']);
  });

  it('does nothing with the setting off', async () => {
    world.segments = HOME;
    world.switchesByItself = false;
    await open();
    await listen('222');
    await visit(CLIMBS);
    expect(written()).toEqual([]);
    expect(found()).not.toBeNull();
  });
});

describe('an answer that lands with Climbs open', () => {
  beforeEach(() => {
    world.segments = CLIMBS;
  });

  it('switches while the list is untouched, once it is settled', async () => {
    await open();
    hear('222');
    await wait(TO_FIRST_ANSWER_MS);
    expect(found()).toMatchObject({ outcome: 'switch', settled: false });
    expect(written()).toEqual([]);
    await wait(SCAN_MS);
    expect(written()).toEqual(['b1']);
  });

  it.each([
    ['while it was listening', open],
    ['before the runtime was there', async () => undefined],
  ])('leaves a list they touched %s', async (when, start) => {
    await start();
    act(() => noteClimbsTouched());
    if (when.startsWith('before')) {
      await open();
    }
    await listen('222');
    expect(written()).toEqual([]);
    expect(found()).toMatchObject({ outcome: 'switch', settled: true });
  });

  it('never opens the picker over the list', async () => {
    world.lookup.boards = [boardAtB, secondAtB];
    await open();
    await listen('222', '333');
    expect(found()).toMatchObject({ outcome: 'ask', settled: true });
    expect(boards.ask).not.toHaveBeenCalled();
  });

  it('leaves the list to somebody who has it read to them', async () => {
    world.screenReader = true;
    await open();
    await listen('222');
    expect(written()).toEqual([]);
  });

  it('counts the player over the list as using it', async () => {
    await open();
    await visit(['play']);
    await visit(CLIMBS);
    await listen('222');
    expect(written()).toEqual([]);
  });

  it('tries a switch that fails once, and then has the card', async () => {
    boards.set.mockRejectedValue(new Error('disk full'));
    await open();
    await listen('222');
    await wait(5_000);
    expect(boards.set).toHaveBeenCalledOnce();
    expect(isClimbsTouched()).toBe(true);
    expect(found()).not.toBeNull();
  });
});

describe('the app left on a list in use', () => {
  const leaveFor = async (ms: number) => {
    await goTo('background');
    await wait(ms);
    await goTo('active');
    await wait(100);
  };

  it('doesn’t so much as start on what the last opening found', async () => {
    world.segments = HOME;
    await open();
    await listen('222');
    await goTo('background');
    // A notification that leads to Climbs.
    await visit(CLIMBS);
    await wait(60_000);
    await goTo('active');
    expect(found()).toMatchObject({ outcome: 'switch', settled: false });
    expect(boards.angleOf).not.toHaveBeenCalled();
  });

  it('starts over after a while away, so the next gym can switch it', async () => {
    world.segments = CLIMBS;
    await open();
    act(() => noteClimbsTouched());
    await leaveFor(60_000);
    expect(isClimbsTouched()).toBe(true);
    await leaveFor(ARRIVAL_MAX_AGE_MS + 1_000);
    expect(isClimbsTouched()).toBe(false);
    await listen('222');
    expect(written()).toEqual(['b1']);
  });
});
