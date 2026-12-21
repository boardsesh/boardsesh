import { describe, it, expect, beforeEach, afterEach } from 'vite-plus/test';
import { asc, eq } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import { foldCategory } from '@boardsesh/comp-scoring';
import type { CompLiveSnapshot } from '@boardsesh/shared-schema/generated';
import { graphql } from 'graphql';
import { db } from '../db/client';
import { schema } from '../graphql/index';
import { compMutations, compQueries } from '../graphql/resolvers/comps';
import { anonCtx, restoreGymCompsFlag, seedCompWorld, type CompSeed } from './helpers/comps-fixtures';
import { control, fall, liveWorld, owner, score, top } from './helpers/comps-live-fixtures';

/**
 * One whole category run through the API the way a host and a judge would,
 * with the standings the board shows checked against the scoring package's
 * fold over the raw rows.
 */

let seed: CompSeed;

beforeEach(async () => {
  seed = await seedCompWorld();
});

afterEach(() => {
  restoreGymCompsFlag();
});

/** The fold over the stored rows, without the backend's loaders, keyed by uuid. */
async function independentFold(categoryUuid: string) {
  const [category] = await db
    .select()
    .from(dbSchema.compCategories)
    .where(eq(dbSchema.compCategories.uuid, categoryUuid));
  const where = <T extends { categoryId: unknown }>(table: T) => eq(table.categoryId as never, category.id);
  const divisions = await db.select().from(dbSchema.compDivisions).where(where(dbSchema.compDivisions));
  const rungs = await db.select().from(dbSchema.compRungs).where(where(dbSchema.compRungs));
  const entrants = await db.select().from(dbSchema.compEntrants).where(where(dbSchema.compEntrants));
  const events = await db
    .select()
    .from(dbSchema.compScoreEvents)
    .where(where(dbSchema.compScoreEvents))
    .orderBy(asc(dbSchema.compScoreEvents.seq));
  const id = (value: number | null) => (value === null ? null : String(value).padStart(20, '0'));
  const state = foldCategory(
    { id: id(category.id)!, lives: category.lives, status: category.status },
    divisions.map((row) => ({
      id: id(row.id)!,
      categoryId: id(row.categoryId)!,
      startRungPosition: row.startRungPosition,
    })),
    rungs.map((row) => ({
      id: id(row.id)!,
      categoryId: id(row.categoryId)!,
      position: row.position,
      spareOfRungId: id(row.spareOfRungId),
      state: row.state,
    })),
    entrants.map((row) => ({
      id: id(row.id)!,
      categoryId: id(row.categoryId)!,
      divisionId: id(row.divisionId)!,
      runningOrder: row.runningOrder,
      status: row.status,
    })),
    events.map((row) => ({
      id: row.id,
      categoryId: id(row.categoryId)!,
      seq: row.seq,
      kind: row.kind,
      entrantId: id(row.entrantId),
      rungId: row.kind === 'void' ? null : id(row.rungId),
      targetEventId: row.targetEventId,
    })),
  );
  const entrantUuid = new Map(entrants.map((row) => [id(row.id), row.uuid]));
  return state.standings.flatMap((division) =>
    division.rows.map((row) => ({
      entrantUuid: entrantUuid.get(row.entrantId),
      place: row.place,
      sharedPlace: row.sharedPlace,
      status: row.status,
      highestToppedPosition: row.highestToppedPosition,
      goesOnToppedRungs: row.goesOnToppedRungs,
    })),
  );
}

/** Every field of the snapshot, so the run also checks the SDL's non-null promises. */
const SNAPSHOT_FIELDS = `
  phase liveCategoryUuid revision lastSeq serverTime
  comp { uuid gymUuid boardUuid boardName name startsAt status }
  lastCall { kind entrantUuid rungUuid at }
  categories {
    categoryUuid status revision lastSeq upNow upNext hostPrompt lastUndoableEventId estimatedStartAt
    liveRung { rungUuid position inCount throughCount complete hasNextRung }
    entrants { entrantUuid status livesLeft outRungUuid outReason goesOnLiveRung highestToppedPosition }
    standings { divisionUuid rows { entrantUuid place sharedPlace status highestToppedPosition goesOnToppedRungs } }
  }
`;

function shownStandings(snapshot: CompLiveSnapshot | null) {
  return (snapshot?.categories[0].standings ?? []).flatMap((division) => division.rows);
}

describe('a scripted category', () => {
  it('runs start to publish with standings that match the fold', async () => {
    const world = await liveWorld(seed, { consenting: ['Ana', 'Ben', 'Cat', 'Dan'], lives: 2 });
    const { Ana, Ben, Cat, Dan } = world.entrants;
    const [rung1, rung2, rung3] = world.rungs;
    await compMutations.setCompEntrantStatus(null, { entrantUuid: Dan, status: 'no_show' }, owner());
    await control('startCompCategory', world.categoryUuid);

    await score(world.categoryUuid, [top(Ana, rung1), fall(Ben, rung1), top(Ben, rung1)]);
    const catOut = await score(world.categoryUuid, [fall(Cat, rung1), fall(Cat, rung1)]);
    expect(catOut.snapshot.lastCall).toMatchObject({ kind: 'out', entrantUuid: Cat, rungUuid: rung1 });
    expect(catOut.snapshot.categories[0].hostPrompt).toBe('next_rung');

    await control('advanceCompRung', world.categoryUuid);
    await score(world.categoryUuid, [fall(Ana, rung2), top(Ana, rung2), fall(Ben, rung2)]);
    await control('advanceCompRung', world.categoryUuid);
    const winner = await score(world.categoryUuid, [top(Ana, rung3)]);
    expect(winner.snapshot.lastCall).toMatchObject({ kind: 'winner', entrantUuid: Ana, rungUuid: rung3 });

    await control('endCompCategory', world.categoryUuid);
    await control('publishCompCategory', world.categoryUuid);

    const shown = await compQueries.boardComp(null, { boardUuid: seed.board.uuid }, anonCtx());
    expect(shown?.phase).toBe('finished');
    const executed = await graphql({
      schema,
      source: `query Shown($boardUuid: ID!) { boardComp(boardUuid: $boardUuid) { ${SNAPSHOT_FIELDS} } }`,
      variableValues: { boardUuid: seed.board.uuid },
      contextValue: anonCtx(),
    });
    expect(executed.errors).toBeUndefined();
    expect(executed.data?.boardComp).toMatchObject({ phase: 'finished', comp: { uuid: world.compUuid } });
    expect(shownStandings(shown)).toEqual(await independentFold(world.categoryUuid));
    expect(shownStandings(shown)).toEqual([
      {
        entrantUuid: Ana,
        place: 1,
        sharedPlace: false,
        status: 'through',
        highestToppedPosition: 3,
        goesOnToppedRungs: 4,
      },
      { entrantUuid: Ben, place: 2, sharedPlace: false, status: 'out', highestToppedPosition: 1, goesOnToppedRungs: 2 },
      {
        entrantUuid: Cat,
        place: 3,
        sharedPlace: false,
        status: 'out',
        highestToppedPosition: null,
        goesOnToppedRungs: 0,
      },
      {
        entrantUuid: Dan,
        place: null,
        sharedPlace: false,
        status: 'no_show',
        highestToppedPosition: null,
        goesOnToppedRungs: 0,
      },
    ]);
  });
});
