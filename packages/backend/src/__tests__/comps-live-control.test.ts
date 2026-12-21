import { describe, it, expect, beforeEach, afterEach } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { compMutations } from '../graphql/resolvers/comps';
import {
  COMP_USERS,
  authCtx,
  insertClimb,
  insertPlaylist,
  restoreGymCompsFlag,
  seedCompWorld,
  type CompSeed,
} from './helpers/comps-fixtures';
import {
  categoryRevision,
  control,
  judge,
  liveWorld,
  owner,
  rungStates,
  score,
  top,
} from './helpers/comps-live-fixtures';

/**
 * The host's control moves (docs/product/gym-comps.md, "Running a category"):
 * what each move writes, the compare-and-set on the category's revision, the
 * one-live-category rules and the comp's status following its categories.
 */

let seed: CompSeed;

beforeEach(async () => {
  seed = await seedCompWorld();
});

afterEach(() => {
  restoreGymCompsFlag();
});

async function categoryRow(categoryUuid: string) {
  const [row] = await db.select().from(dbSchema.compCategories).where(eq(dbSchema.compCategories.uuid, categoryUuid));
  return row;
}

/** A second category on a comp, with a one-climb ladder and a division, made ready. */
async function readyCategory(compUuid: string, name: string) {
  const added = await compMutations.addCompCategory(null, { input: { compUuid, name, angle: 40 } }, owner());
  const category = added.categories.find((candidate) => candidate.name === name)!;
  const playlist = await insertPlaylist(COMP_USERS.owner, [await insertClimb({ name: `${name} 1` })]);
  await compMutations.importCompLadder(
    null,
    { input: { categoryUuid: category.uuid, playlistUuid: playlist.uuid } },
    owner(),
  );
  await compMutations.addCompDivision(null, { input: { categoryUuid: category.uuid, name: 'Open' } }, owner());
  await compMutations.setCompCategoryReady(null, { categoryUuid: category.uuid, ready: true }, owner());
  return category;
}

async function compStatus(compUuid: string) {
  const [row] = await db
    .select({ status: dbSchema.comps.status })
    .from(dbSchema.comps)
    .where(eq(dbSchema.comps.uuid, compUuid));
  return row.status;
}

describe('start', () => {
  it('lights the first climb, stamps started_at and takes the comp live', async () => {
    const world = await liveWorld(seed);
    const result = await control('startCompCategory', world.categoryUuid);

    expect(result.status).toBe('applied');
    const row = await categoryRow(world.categoryUuid);
    expect(row.status).toBe('live');
    expect(row.startedAt).not.toBeNull();
    expect(result.revision).toBe(row.revision);
    expect(await compStatus(world.compUuid)).toBe('live');
    const states = await rungStates(world.categoryUuid);
    expect(world.rungs.map((uuid) => states[uuid])).toEqual(['live', 'pending', 'pending']);
    expect(result.snapshot.phase).toBe('live');
    expect(result.snapshot.liveCategoryUuid).toBe(world.categoryUuid);
    expect(result.snapshot.categories[0].liveRung?.rungUuid).toBe(world.rungs[0]);
  });

  it('refuses a stale revision with the state that won, and changes nothing', async () => {
    const world = await liveWorld(seed);
    const staleRevision = await categoryRevision(world.categoryUuid);
    await control('startCompCategory', world.categoryUuid);
    const revisionAfterStart = await categoryRevision(world.categoryUuid);

    const result = await control('advanceCompRung', world.categoryUuid, owner(), staleRevision);

    expect(result.status).toBe('conflict');
    expect(result.revision).toBe(revisionAfterStart);
    expect(result.snapshot.categories[0].status).toBe('live');
    expect(result.snapshot.categories[0].revision).toBe(revisionAfterStart);
    expect(result.snapshot.categories[0].liveRung?.rungUuid).toBe(world.rungs[0]);
    expect(await categoryRevision(world.categoryUuid)).toBe(revisionAfterStart);
  });

  it('refuses judges, and a move the status does not allow', async () => {
    const world = await liveWorld(seed);
    await expect(control('startCompCategory', world.categoryUuid, judge())).rejects.toMatchObject({
      extensions: { code: 'FORBIDDEN' },
    });
    await expect(control('advanceCompRung', world.categoryUuid)).rejects.toMatchObject({
      extensions: { code: 'CONFLICT' },
    });
    await expect(control('startCompCategory', world.categoryUuid, authCtx(COMP_USERS.stranger))).rejects.toMatchObject({
      extensions: { code: 'NOT_FOUND' },
    });
  });

  it('allows one live category per comp and one live comp per board', async () => {
    const world = await liveWorld(seed, { start: true });
    const second = await liveWorld(seed);
    await expect(control('startCompCategory', second.categoryUuid)).rejects.toMatchObject({
      extensions: { code: 'CONFLICT' },
    });

    const youth = await readyCategory(world.compUuid, 'Youth');
    await expect(control('startCompCategory', youth.uuid)).rejects.toThrow(/End Open before starting another/);

    await control('endCompCategory', world.categoryUuid);
    expect((await control('startCompCategory', youth.uuid)).status).toBe('applied');
    // The board is still taken while any category of the first comp is to run.
    await expect(control('startCompCategory', second.categoryUuid)).rejects.toMatchObject({
      extensions: { code: 'CONFLICT' },
    });
    await control('endCompCategory', youth.uuid);
    expect(await compStatus(world.compUuid)).toBe('finished');
    expect((await control('startCompCategory', second.categoryUuid)).status).toBe('applied');
  });
});

describe('two consoles at once', () => {
  it('applies one of two moves made at the same revision and answers the other with the winner', async () => {
    const world = await liveWorld(seed, { start: true });
    const revision = await categoryRevision(world.categoryUuid);
    const outcomes = await Promise.all([
      control('pauseCompCategory', world.categoryUuid, owner(), revision),
      control('advanceCompRung', world.categoryUuid, authCtx(COMP_USERS.editor), revision),
    ]);

    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(['applied', 'conflict']);
    expect(outcomes.every((outcome) => outcome.revision === revision + 1)).toBe(true);
    expect(await categoryRevision(world.categoryUuid)).toBe(revision + 1);
  });

  it('starts only one of two comps on one board started together', async () => {
    const first = await liveWorld(seed);
    const second = await liveWorld(seed);
    const outcomes = await Promise.allSettled([
      control('startCompCategory', first.categoryUuid),
      control('startCompCategory', second.categoryUuid),
    ]);
    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(['fulfilled', 'rejected']);
    const live = await db.select().from(dbSchema.comps).where(eq(dbSchema.comps.status, 'live'));
    expect(live).toHaveLength(1);
  });
});

describe('running the ladder', () => {
  it('advances to the next climb, pauses and resumes', async () => {
    const world = await liveWorld(seed, { start: true });
    await control('advanceCompRung', world.categoryUuid);
    let states = await rungStates(world.categoryUuid);
    expect(world.rungs.map((uuid) => states[uuid])).toEqual(['done', 'live', 'pending']);

    await control('pauseCompCategory', world.categoryUuid);
    expect((await categoryRow(world.categoryUuid)).status).toBe('paused');
    await expect(control('pauseCompCategory', world.categoryUuid)).rejects.toMatchObject({
      extensions: { code: 'CONFLICT' },
    });
    await control('resumeCompCategory', world.categoryUuid);
    expect((await categoryRow(world.categoryUuid)).status).toBe('live');

    await control('advanceCompRung', world.categoryUuid);
    await expect(control('advanceCompRung', world.categoryUuid)).rejects.toThrow(/last climb/);
    states = await rungStates(world.categoryUuid);
    expect(world.rungs.map((uuid) => states[uuid])).toEqual(['done', 'done', 'live']);
  });

  it('swaps the live climb for its spare, writing the event and the rung rows together', async () => {
    const world = await liveWorld(seed, { sparesAt: [1], start: true });
    const result = await control('swapCompRung', world.categoryUuid);

    const states = await rungStates(world.categoryUuid);
    expect(states[world.rungs[0]]).toBe('done');
    expect(states[world.spares[1][0]]).toBe('live');
    const events = await db.select().from(dbSchema.compScoreEvents);
    expect(events.map((event) => event.kind)).toEqual(['rung_swapped']);
    expect(events[0].seq).toBe(1);
    expect(result.snapshot.categories[0].liveRung?.rungUuid).toBe(world.spares[1][0]);
    expect(result.snapshot.categories[0].lastSeq).toBe(1);

    await expect(control('swapCompRung', world.categoryUuid)).rejects.toThrow(/no spare/i);
  });

  it('skips the live climb, leaving nothing lit until the host advances', async () => {
    const world = await liveWorld(seed, { start: true });
    await control('skipCompRung', world.categoryUuid);

    let states = await rungStates(world.categoryUuid);
    expect(states[world.rungs[0]]).toBe('skipped');
    const [event] = await db.select().from(dbSchema.compScoreEvents);
    expect(event.kind).toBe('rung_skipped');

    await control('advanceCompRung', world.categoryUuid);
    states = await rungStates(world.categoryUuid);
    expect(world.rungs.map((uuid) => states[uuid])).toEqual(['skipped', 'live', 'pending']);
  });
});

describe('end, reopen and publish', () => {
  it('ends, reopens on the same climb, and publishes; the comp follows its categories', async () => {
    const world = await liveWorld(seed, { start: true });
    await score(world.categoryUuid, [top(world.entrants.Ana, world.rungs[0])]);

    await control('endCompCategory', world.categoryUuid);
    let row = await categoryRow(world.categoryUuid);
    expect(row.status).toBe('finished');
    expect(row.finishedAt).not.toBeNull();
    expect(await compStatus(world.compUuid)).toBe('finished');

    await control('reopenCompCategory', world.categoryUuid);
    row = await categoryRow(world.categoryUuid);
    expect(row.status).toBe('live');
    expect(row.finishedAt).toBeNull();
    expect(await compStatus(world.compUuid)).toBe('live');
    expect((await rungStates(world.categoryUuid))[world.rungs[0]]).toBe('live');

    await expect(control('publishCompCategory', world.categoryUuid)).rejects.toMatchObject({
      extensions: { code: 'CONFLICT' },
    });
    await control('endCompCategory', world.categoryUuid);
    const published = await control('publishCompCategory', world.categoryUuid);
    row = await categoryRow(world.categoryUuid);
    expect(row.status).toBe('published');
    expect(row.publishedAt).not.toBeNull();
    expect((await rungStates(world.categoryUuid))[world.rungs[0]]).toBe('done');
    expect(await compStatus(world.compUuid)).toBe('finished');
    expect(published.snapshot.phase).toBe('finished');
  });

  it('keeps the comp live while another category is still to run', async () => {
    const world = await liveWorld(seed, { start: true });
    await compMutations.addCompCategory(
      null,
      { input: { compUuid: world.compUuid, name: 'Youth', angle: 40 } },
      owner(),
    );
    await control('endCompCategory', world.categoryUuid);
    expect(await compStatus(world.compUuid)).toBe('live');
    const snapshot = (await control('reopenCompCategory', world.categoryUuid)).snapshot;
    expect(snapshot.phase).toBe('live');
  });

  it('finishes the comp and frees the board when the host deletes the category left to run', async () => {
    const world = await liveWorld(seed, { start: true });
    const youth = await readyCategory(world.compUuid, 'Youth');
    await control('endCompCategory', world.categoryUuid);
    expect(await compStatus(world.compUuid)).toBe('live');
    const second = await liveWorld(seed);
    await expect(control('startCompCategory', second.categoryUuid)).rejects.toMatchObject({
      extensions: { code: 'CONFLICT' },
    });

    // A ready category goes back to draft before it can be deleted.
    await compMutations.setCompCategoryReady(null, { categoryUuid: youth.uuid, ready: false }, owner());
    await compMutations.deleteCompCategory(null, { categoryUuid: youth.uuid }, owner());
    expect(await compStatus(world.compUuid)).toBe('finished');
    expect((await control('startCompCategory', second.categoryUuid)).status).toBe('applied');
  });
});
