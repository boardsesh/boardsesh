import { describe, it, expect, beforeEach, afterEach } from 'vite-plus/test';
import { v4 as uuidv4 } from 'uuid';
import { asc, eq } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../db/client';
import {
  restoreGymCompsFlag,
  seedCompWorld,
  setCategoryStatus,
  setRungState,
  type CompSeed,
} from './helpers/comps-fixtures';
import {
  categoryRevision,
  control,
  fall,
  judge,
  liveWorld,
  owner,
  rungStates,
  score,
  top,
  voidOf,
} from './helpers/comps-live-fixtures';

/**
 * `recordCompScoreEvents` (docs/product/gym-comps.md, "Scoring"): seqs under
 * concurrent judges, retries, per-event refusals, when scoring is allowed, and
 * undoing a swap or skip by voiding it.
 */

let seed: CompSeed;

beforeEach(async () => {
  seed = await seedCompWorld();
});

afterEach(() => {
  restoreGymCompsFlag();
});

async function storedEvents() {
  return db
    .select({ id: dbSchema.compScoreEvents.id, seq: dbSchema.compScoreEvents.seq, kind: dbSchema.compScoreEvents.kind })
    .from(dbSchema.compScoreEvents)
    .orderBy(asc(dbSchema.compScoreEvents.seq));
}

async function lastEventSeq(categoryUuid: string): Promise<number> {
  const [row] = await db
    .select({ lastEventSeq: dbSchema.compCategories.lastEventSeq })
    .from(dbSchema.compCategories)
    .where(eq(dbSchema.compCategories.uuid, categoryUuid));
  return row.lastEventSeq;
}

describe('seqs', () => {
  it('gives two judges writing at once distinct, gap-free seqs', async () => {
    const names = Array.from({ length: 12 }, (_, index) => `Climber ${index + 1}`);
    const world = await liveWorld(seed, { consenting: names, start: true });
    const batches = names.map((name, index) =>
      score(world.categoryUuid, [fall(world.entrants[name], world.rungs[0])], index % 2 === 0 ? judge() : owner()),
    );
    const results = (await Promise.all(batches)).flatMap((batch) => batch.results);

    expect(results.every((result) => result.accepted)).toBe(true);
    const seqs = results.map((result) => result.seq).sort((left, right) => left! - right!);
    expect(seqs).toEqual(names.map((_, index) => index + 1));
    expect((await storedEvents()).map((event) => event.seq)).toEqual(seqs);
    expect(await lastEventSeq(world.categoryUuid)).toBe(names.length);
  });

  it('answers a retried batch as before and writes nothing', async () => {
    const world = await liveWorld(seed, { start: true });
    const batch = [top(world.entrants.Ana, world.rungs[0]), fall(world.entrants.Ben, world.rungs[0])];
    const first = await score(world.categoryUuid, batch);
    const revision = await categoryRevision(world.categoryUuid);

    const retried = await score(world.categoryUuid, batch);

    expect(retried.results).toEqual(first.results);
    expect(first.results.map((result) => result.seq)).toEqual([1, 2]);
    expect(await storedEvents()).toHaveLength(2);
    expect(await lastEventSeq(world.categoryUuid)).toBe(2);
    expect(await categoryRevision(world.categoryUuid)).toBe(revision);
  });

  it('refuses an id another category already used', async () => {
    const world = await liveWorld(seed, { start: true });
    const other = await liveWorld(seed);
    await setCategoryStatus(other.categoryUuid, 'live');
    await setRungState(other.rungs[0], 'live');
    const shared = uuidv4();
    await score(world.categoryUuid, [top(world.entrants.Ana, world.rungs[0], shared)]);

    const result = await score(other.categoryUuid, [top(other.entrants.Ana, other.rungs[0], shared)]);
    expect(result.results[0]).toMatchObject({ accepted: false, reason: 'duplicate_id', seq: null });
  });
});

describe('refusals', () => {
  it('reports each refused event with its reason and still commits the rest', async () => {
    const world = await liveWorld(seed, { start: true });
    const revision = await categoryRevision(world.categoryUuid);
    const result = await score(world.categoryUuid, [
      top(world.entrants.Ana, world.rungs[0]),
      top(world.entrants.Ana, world.rungs[0]),
      fall(world.entrants.Ben, world.rungs[1]),
      top(uuidv4(), world.rungs[0]),
      { id: uuidv4(), kind: 'fall', entrantUuid: world.entrants.Ben },
      fall(world.entrants.Ben, world.rungs[0]),
    ]);

    expect(result.results.map((line) => [line.accepted, line.seq, line.reason])).toEqual([
      [true, 1, null],
      [false, null, 'already_topped'],
      [false, null, 'rung_not_reached'],
      [false, null, 'unknown_entrant'],
      [false, null, 'missing_rung'],
      [true, 2, null],
    ]);
    expect((await storedEvents()).map((event) => event.seq)).toEqual([1, 2]);
    // Scoring never moves the revision the host's console compares.
    expect(await categoryRevision(world.categoryUuid)).toBe(revision);
  });

  it('scores only while live or paused; voids also once finished', async () => {
    const world = await liveWorld(seed);
    const early = await score(world.categoryUuid, [top(world.entrants.Ana, world.rungs[0])]);
    expect(early.results[0].reason).toBe('category_closed');

    await control('startCompCategory', world.categoryUuid);
    const anaTop = top(world.entrants.Ana, world.rungs[0]);
    await score(world.categoryUuid, [anaTop]);
    await control('pauseCompCategory', world.categoryUuid);
    const whilePaused = await score(world.categoryUuid, [fall(world.entrants.Ben, world.rungs[0])]);
    expect(whilePaused.results[0].accepted).toBe(true);

    await control('endCompCategory', world.categoryUuid);
    const late = await score(world.categoryUuid, [fall(world.entrants.Ben, world.rungs[0])]);
    expect(late.results[0].reason).toBe('category_closed');
    const corrected = await score(world.categoryUuid, [voidOf(anaTop.id)]);
    expect(corrected.results[0].accepted).toBe(true);
    const ana = corrected.snapshot.categories[0].entrants.find((entrant) => entrant.entrantUuid === world.entrants.Ana);
    expect(ana?.highestToppedPosition).toBeNull();
  });

  it('refuses a go on a climb that was swapped out, which would count for nothing', async () => {
    const world = await liveWorld(seed, { sparesAt: [1], start: true });
    await control('swapCompRung', world.categoryUuid);

    const result = await score(world.categoryUuid, [
      top(world.entrants.Ana, world.rungs[0]),
      top(world.entrants.Ana, world.spares[1][0]),
    ]);
    expect(result.results.map((line) => line.reason)).toEqual(['rung_not_active', null]);
  });

  it('records a withdrawal and puts the climber out', async () => {
    const world = await liveWorld(seed, { start: true });
    const result = await score(world.categoryUuid, [
      { id: uuidv4(), kind: 'withdraw', entrantUuid: world.entrants.Ben, rungUuid: world.rungs[0] },
    ]);
    expect(result.results[0].accepted).toBe(true);
    const ben = result.snapshot.categories[0].entrants.find((entrant) => entrant.entrantUuid === world.entrants.Ben);
    expect(ben).toMatchObject({ status: 'out', outReason: 'withdrawn' });
  });
});

describe('undoing a swap or skip', () => {
  async function swapEventId(): Promise<string> {
    const [swap] = (await storedEvents()).filter((event) => event.kind === 'rung_swapped');
    return swap.id;
  }

  it('lets a host void a swap while that climb is still up, putting the rows back', async () => {
    const world = await liveWorld(seed, { sparesAt: [1], start: true });
    await control('swapCompRung', world.categoryUuid);
    const swapId = await swapEventId();
    const revision = await categoryRevision(world.categoryUuid);

    const byJudge = await score(world.categoryUuid, [voidOf(swapId)], judge());
    expect(byJudge.results[0].reason).toBe('host_only');

    const undo = voidOf(swapId);
    const byHost = await score(world.categoryUuid, [undo], owner());
    expect(byHost.results[0].accepted).toBe(true);
    const states = await rungStates(world.categoryUuid);
    expect(states[world.rungs[0]]).toBe('live');
    expect(states[world.spares[1][0]]).toBe('pending');
    // Which climb is live changed, so a console that saw the swap must reload.
    expect(await categoryRevision(world.categoryUuid)).toBe(revision + 1);
    expect(byHost.snapshot.categories[0].liveRung?.rungUuid).toBe(world.rungs[0]);

    const redo = await score(world.categoryUuid, [voidOf(undo.id)], owner());
    expect(redo.results[0].reason).toBe('ladder_redo');
  });

  it('refuses to undo a swap once the host has moved on', async () => {
    const world = await liveWorld(seed, { sparesAt: [1], start: true });
    await control('swapCompRung', world.categoryUuid);
    await control('advanceCompRung', world.categoryUuid);

    const result = await score(world.categoryUuid, [voidOf(await swapEventId())], owner());
    expect(result.results[0].reason).toBe('ladder_moved_on');
    expect((await rungStates(world.categoryUuid))[world.rungs[1]]).toBe('live');
  });

  it('undoes a skip before anything else is lit, and not after', async () => {
    const world = await liveWorld(seed, { start: true });
    await control('skipCompRung', world.categoryUuid);
    const [skip] = await storedEvents();
    const undone = await score(world.categoryUuid, [voidOf(skip.id)], owner());
    expect(undone.results[0].accepted).toBe(true);
    expect((await rungStates(world.categoryUuid))[world.rungs[0]]).toBe('live');

    await control('skipCompRung', world.categoryUuid);
    await control('advanceCompRung', world.categoryUuid);
    const skips = (await storedEvents()).filter((event) => event.kind === 'rung_skipped');
    const tooLate = await score(world.categoryUuid, [voidOf(skips[1].id)], owner());
    expect(tooLate.results[0].reason).toBe('ladder_moved_on');
  });
});
