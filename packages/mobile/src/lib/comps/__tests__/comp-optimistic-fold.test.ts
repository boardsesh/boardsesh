import { describe, expect, it } from 'vitest';
import type { CompLiveCategory } from '@boardsesh/graphql/operations/comp-live';
import { foldWaitingTaps } from '../comp-optimistic-fold';
import type { CompTap, CompTapRecord } from '../comp-score-outbox';
import { CATEGORY_UUID, ServerLog, ladder, makeTap, rungId, snapshotOf } from './comp-live-test-snapshot';

/** What the pad shows from a live category: the fields the optimistic fold must get right. */
function padView(category: CompLiveCategory) {
  return {
    upNow: category.upNow ?? null,
    upNext: category.upNext,
    hostPrompt: category.hostPrompt ?? null,
    liveRung: category.liveRung
      ? {
          inCount: category.liveRung.inCount,
          throughCount: category.liveRung.throughCount,
          complete: category.liveRung.complete,
        }
      : null,
    entrants: category.entrants.map((entrant) => ({
      id: entrant.entrantUuid,
      status: entrant.status,
      livesLeft: entrant.livesLeft,
      goesOnLiveRung: entrant.goesOnLiveRung,
      outRungUuid: entrant.outRungUuid ?? null,
      outReason: entrant.outReason ?? null,
    })),
  };
}

function counted(tap: CompTap, seq: number): CompTapRecord {
  return { ...tap, outcome: 'counted', seq, reason: null };
}

/**
 * Folds `waiting` onto the server's snapshot of `log`, then lets the server
 * record the same taps, and checks the pad saw what the server's next
 * snapshot says.
 */
function expectFoldMatchesServer(
  log: ServerLog,
  livePosition: number,
  waiting: CompTap[],
  history: CompTapRecord[] = [],
) {
  const before = snapshotOf(ladder(livePosition), log.events);
  const optimistic = foldWaitingTaps(before, CATEGORY_UUID, waiting, history);
  expect(optimistic?.folded).toBe(true);
  log.record(waiting);
  const after = snapshotOf(ladder(livePosition), log.events);
  expect(padView(optimistic!.category)).toEqual(padView(after.categories[0]));
  return optimistic!;
}

describe('foldWaitingTaps', () => {
  it('returns the snapshot unchanged when nothing waits', () => {
    const snapshot = snapshotOf(ladder(1), []);
    const result = foldWaitingTaps(snapshot, CATEGORY_UUID, []);
    expect(result).toEqual({ category: snapshot.categories[0], folded: true, refusedTapIds: [] });
  });

  it('returns null for a category the snapshot does not have', () => {
    expect(foldWaitingTaps(snapshotOf(ladder(1), []), 'nope', [])).toBeNull();
  });

  it('folds a fall and a send on the first climb', () => {
    const log = new ServerLog();
    expectFoldMatchesServer(log, 1, [makeTap('fall', 'sam', rungId(1)), makeTap('top', 'mia', rungId(1))]);
  });

  it('matches the server across a whole category, a few taps at a time', () => {
    const log = new ServerLog();
    // Climb 1: Sam sends, Mia falls twice then sends, Ana falls out, Jo sends first go.
    expectFoldMatchesServer(log, 1, [makeTap('top', 'sam', rungId(1)), makeTap('fall', 'mia', rungId(1))]);
    expectFoldMatchesServer(log, 1, [makeTap('fall', 'ana', rungId(1)), makeTap('top', 'jo', rungId(1))]);
    expectFoldMatchesServer(log, 1, [makeTap('fall', 'mia', rungId(1)), makeTap('fall', 'ana', rungId(1))]);
    expectFoldMatchesServer(log, 1, [makeTap('top', 'mia', rungId(1)), makeTap('fall', 'ana', rungId(1))]);
    // Climb 2: lives carry over (Mia has one left).
    expectFoldMatchesServer(log, 2, [makeTap('fall', 'sam', rungId(2))]);
    expectFoldMatchesServer(log, 2, [makeTap('fall', 'mia', rungId(2)), makeTap('top', 'jo', rungId(2))]);
    expectFoldMatchesServer(log, 2, [makeTap('top', 'sam', rungId(2))]);
    // Climb 3: the youth division starts here.
    expectFoldMatchesServer(log, 3, [makeTap('fall', 'lee', rungId(3)), makeTap('top', 'sam', rungId(3))]);
    expectFoldMatchesServer(log, 3, [makeTap('withdraw', 'jo', rungId(3)), makeTap('fall', 'lee', rungId(3))]);
    expectFoldMatchesServer(log, 3, [makeTap('top', 'lee', rungId(3))]);
  });

  it('folds an Undo of a tap still waiting', () => {
    const log = new ServerLog();
    log.add('top', 'sam', rungId(1));
    const fall = makeTap('fall', 'mia', rungId(1));
    const result = expectFoldMatchesServer(log, 1, [fall, makeTap('void', null, null, fall.id)]);
    expect(result.category.lastUndoableEventId).toBe('e1');
  });

  it('folds an Undo of a tap the server already counted', () => {
    const log = new ServerLog();
    log.add('fall', 'sam', rungId(1));
    const fall = makeTap('fall', 'sam', rungId(1));
    log.record([fall]);
    log.add('top', 'mia', rungId(1));
    const undo = makeTap('void', null, null, fall.id);
    const result = expectFoldMatchesServer(log, 1, [undo], [counted(fall, 2)]);
    expect(result.category.entrants.find((entrant) => entrant.entrantUuid === 'sam')?.livesLeft).toBe(2);
  });

  it('brings a climber back from out when their last fall is undone', () => {
    const log = new ServerLog();
    log.add('fall', 'ana', rungId(1));
    log.add('fall', 'ana', rungId(1));
    const lastFall = makeTap('fall', 'ana', rungId(1));
    log.record([lastFall]);
    const before = snapshotOf(ladder(1), log.events);
    expect(before.categories[0].entrants.find((entrant) => entrant.entrantUuid === 'ana')?.status).toBe('out');
    const result = expectFoldMatchesServer(log, 1, [makeTap('void', null, null, lastFall.id)], [counted(lastFall, 3)]);
    expect(result.category.entrants.find((entrant) => entrant.entrantUuid === 'ana')?.status).toBe('in');
  });

  it('calls a go on a climber who is already out refused, as the server will', () => {
    const log = new ServerLog();
    log.add('fall', 'ana', rungId(1));
    log.add('fall', 'ana', rungId(1));
    log.add('fall', 'ana', rungId(1));
    const late = makeTap('top', 'ana', rungId(1));
    const result = foldWaitingTaps(snapshotOf(ladder(1), log.events), CATEGORY_UUID, [late]);
    expect(result?.refusedTapIds).toEqual([late.id]);
  });

  it('shows the snapshot unchanged when it cannot be rebuilt', () => {
    const log = new ServerLog();
    log.add('top', 'sam', rungId(1));
    const snapshot = snapshotOf(ladder(1), log.events);
    // A snapshot that disagrees with itself: Sam through with no go on the climb.
    const broken = {
      ...snapshot,
      categories: [
        {
          ...snapshot.categories[0],
          entrants: snapshot.categories[0].entrants.map((entrant) =>
            entrant.entrantUuid === 'sam' ? { ...entrant, goesOnLiveRung: 0 } : entrant,
          ),
        },
      ],
    };
    const result = foldWaitingTaps(broken, CATEGORY_UUID, [makeTap('fall', 'mia', rungId(1))]);
    expect(result?.folded).toBe(false);
    expect(result?.category).toBe(broken.categories[0]);
  });

  it('leaves a go on a swapped-out climb uncounted, as the server does', () => {
    const log = new ServerLog();
    log.add('top', 'sam', rungId(1));
    log.add('top', 'mia', rungId(1));
    log.add('top', 'ana', rungId(1));
    log.add('top', 'jo', rungId(1));
    log.add('rung_swapped', null, rungId(2));
    const rungs = ladder(2, [2]);
    const before = snapshotOf(rungs, log.events);
    const stale = makeTap('fall', 'sam', rungId(2));
    const result = foldWaitingTaps(before, CATEGORY_UUID, [stale]);
    expect(result?.folded).toBe(true);
    expect(result?.refusedTapIds).toEqual([stale.id]);
    expect(padView(result!.category)).toEqual(padView(before.categories[0]));
  });

  it('keeps a refused go out when a later Undo would let it count', () => {
    // Sent, then a stray Fell (refused: Mia is through), then Undo of the send.
    // The server never stored the Fell, so Mia is back in with all her lives.
    const log = new ServerLog();
    log.add('fall', 'sam', rungId(1));
    const sent = makeTap('top', 'mia', rungId(1));
    const stray = makeTap('fall', 'mia', rungId(1));
    const waiting = [sent, stray, makeTap('void', null, null, sent.id)];
    const before = snapshotOf(ladder(1), log.events);
    const optimistic = foldWaitingTaps(before, CATEGORY_UUID, waiting);
    expect(optimistic?.refusedTapIds).toEqual([stray.id]);
    expect(log.submit(waiting, ladder(1)).map((result) => result.accepted)).toEqual([true, false, true]);
    expect(padView(optimistic!.category)).toEqual(padView(snapshotOf(ladder(1), log.events).categories[0]));
  });
});

describe('foldWaitingTaps, goes on an earlier climb', () => {
  it('leaves an Undo of a go on an earlier climb to the server', () => {
    const log = new ServerLog();
    const fall = makeTap('fall', 'sam', rungId(1));
    log.record([fall]);
    log.add('top', 'sam', rungId(1));
    log.add('top', 'mia', rungId(1));
    log.add('top', 'ana', rungId(1));
    log.add('top', 'jo', rungId(1));
    const before = snapshotOf(ladder(2), log.events);
    const result = foldWaitingTaps(before, CATEGORY_UUID, [makeTap('void', null, null, fall.id)], [counted(fall, 1)]);
    expect(result?.folded).toBe(true);
    expect(padView(result!.category)).toEqual(padView(before.categories[0]));
  });
});

describe('foldWaitingTaps against random categories', () => {
  /** A small deterministic generator, so a failure replays. */
  function random(seed: number) {
    let state = seed;
    return () => {
      state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
      return state / 2_147_483_648;
    };
  }

  it.each(Array.from({ length: 24 }, (_, index) => index + 1))('matches the server at every step (seed %i)', (seed) => {
    const next = random(seed);
    const log = new ServerLog();
    const history: CompTapRecord[] = [];
    let position = 1;
    for (let step = 0; step < 60; step += 1) {
      const before = snapshotOf(ladder(position), log.events);
      const live = before.categories[0];
      if (live.hostPrompt === 'next_rung' && position < 5) {
        position += 1;
        continue;
      }
      if (live.hostPrompt === 'end_category' || live.hostPrompt === 'next_rung') {
        break;
      }
      const waiting: CompTap[] = [];
      const taps = 1 + Math.floor(next() * 3);
      for (let index = 0; index < taps; index += 1) {
        const roll = next();
        const entrants = live.entrants.filter((entrant) => entrant.status !== 'no_show');
        const entrant = entrants[Math.floor(next() * entrants.length)];
        // The pad offers Undo on goes only (never on an Undo), and on the climb
        // being climbed: a go undone on an earlier climb shows once the server
        // answers (see the test above).
        const pool = [
          ...history.filter((record) => record.kind !== 'void' && record.rungUuid === rungId(position)),
          ...waiting.filter((tap) => tap.kind !== 'void'),
        ].map((tap) => tap.id);
        if (roll < 0.15 && pool.length > 0) {
          waiting.push(makeTap('void', null, null, pool[Math.floor(next() * pool.length)]));
        } else if (roll < 0.2) {
          waiting.push(makeTap('withdraw', entrant.entrantUuid, rungId(position)));
        } else {
          waiting.push(makeTap(roll < 0.55 ? 'top' : 'fall', live.upNow ?? entrant.entrantUuid, rungId(position)));
        }
      }
      const optimistic = foldWaitingTaps(before, CATEGORY_UUID, waiting, history);
      expect(optimistic?.folded).toBe(true);
      const results = log.submit(waiting, ladder(position));
      const after = snapshotOf(ladder(position), log.events);
      expect(padView(optimistic!.category)).toEqual(padView(after.categories[0]));
      waiting.forEach((tap, index) => {
        const result = results[index];
        history.push({ ...tap, outcome: result.accepted ? 'counted' : 'refused', seq: result.seq, reason: null });
      });
    }
  });
});
