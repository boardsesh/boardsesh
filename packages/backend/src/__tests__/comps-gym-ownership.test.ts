import { describe, it, expect, beforeEach, afterEach } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { compMutations, compQueries, requireCompStaff } from '../graphql/resolvers/comps';
import {
  COMP_USERS,
  anonCtx,
  authCtx,
  createCompWithCategory,
  restoreGymCompsFlag,
  seedCompWorld,
  type CompSeed,
} from './helpers/comps-fixtures';

/**
 * Which gym a comp belongs to (docs/product/gym-comps.md, "Roles"): the same
 * rule lists it and decides who hosts it. Its own gym, followed to the
 * survivor after a merge; the board's gym only once its own gym is gone. A
 * board moved to another gym without a merge leaves its comps behind.
 *
 * Gym A is the seed's gym (owner and editor host there). Gym B is the other
 * gym; its owner is the seed's "stranger".
 */

let seed: CompSeed;
const ownerOfA = () => authCtx(COMP_USERS.owner);
const ownerOfB = () => authCtx(COMP_USERS.stranger);

beforeEach(async () => {
  seed = await seedCompWorld();
});

afterEach(() => {
  restoreGymCompsFlag();
});

async function gymB() {
  const [board] = await db
    .select({ gymId: dbSchema.userBoards.gymId })
    .from(dbSchema.userBoards)
    .where(eq(dbSchema.userBoards.id, seed.otherGymBoard.id));
  const [gym] = await db
    .select()
    .from(dbSchema.gyms)
    .where(eq(dbSchema.gyms.id, board.gymId ?? -1));
  return gym;
}

async function moveCompBoardTo(gymId: number): Promise<void> {
  await db.update(dbSchema.userBoards).set({ gymId }).where(eq(dbSchema.userBoards.id, seed.board.id));
}

async function deleteGymA(mergedIntoGymId: number | null): Promise<void> {
  await db
    .update(dbSchema.gyms)
    .set({ mergedIntoGymId, deletedAt: new Date() })
    .where(eq(dbSchema.gyms.id, seed.gym.id));
}

describe('the gym a comp belongs to', () => {
  it("stays with gym A when A's board is moved to gym B without a merge", async () => {
    const { comp: draft } = await createCompWithCategory(seed);
    const { comp: scheduled } = await createCompWithCategory(seed, { startsAt: '2027-01-09T05:00:00Z' });
    await compMutations.scheduleComp(null, { compUuid: scheduled.uuid }, ownerOfA());
    const gymOfB = await gymB();
    await moveCompBoardTo(gymOfB.id);

    // B's editors see nothing of A's comps, draft or scheduled, and cannot run them.
    expect(await compQueries.gymComps(null, { gymUuid: gymOfB.uuid }, ownerOfB())).toEqual([]);
    expect(await compQueries.gymComps(null, { gymUuid: gymOfB.uuid }, anonCtx())).toEqual([]);
    expect(await compQueries.compSetup(null, { compUuid: draft.uuid }, ownerOfB())).toBeNull();
    await expect(requireCompStaff(draft.uuid, COMP_USERS.stranger)).rejects.toMatchObject({
      extensions: { code: 'NOT_FOUND' },
    });
    await expect(
      compMutations.updateComp(null, { input: { compUuid: draft.uuid, name: 'Taken over' } }, ownerOfB()),
    ).rejects.toMatchObject({ extensions: { code: 'NOT_FOUND' } });

    // A's editors still list and host both.
    const forEditorOfA = await compQueries.gymComps(null, { gymUuid: seed.gym.uuid }, authCtx(COMP_USERS.editor));
    expect(forEditorOfA.map((summary) => [summary.uuid, summary.viewerRole])).toEqual(
      expect.arrayContaining([
        [draft.uuid, 'host'],
        [scheduled.uuid, 'host'],
      ]),
    );
    expect(forEditorOfA).toHaveLength(2);
    const setupForA = await compQueries.compSetup(null, { compUuid: draft.uuid }, authCtx(COMP_USERS.editor));
    expect(setupForA).toMatchObject({ viewerRole: 'host', gymUuid: seed.gym.uuid });
  });

  it("moves to gym B when gym A is merged into it, run by B's editors", async () => {
    const { comp: draft } = await createCompWithCategory(seed);
    const { comp: scheduled } = await createCompWithCategory(seed, { startsAt: '2027-01-09T05:00:00Z' });
    await compMutations.scheduleComp(null, { compUuid: scheduled.uuid }, ownerOfA());
    // The way a merge does it: boards move, comps keep their gym id.
    const gymOfB = await gymB();
    await moveCompBoardTo(gymOfB.id);
    await deleteGymA(gymOfB.id);

    const forOwnerOfB = await compQueries.gymComps(null, { gymUuid: gymOfB.uuid }, ownerOfB());
    expect(forOwnerOfB.map((summary) => [summary.uuid, summary.viewerRole])).toEqual([
      [scheduled.uuid, 'host'],
      [draft.uuid, 'host'],
    ]);
    expect(
      (await compQueries.gymComps(null, { gymUuid: gymOfB.uuid }, anonCtx())).map((summary) => summary.uuid),
    ).toEqual([scheduled.uuid]);
    await expect(requireCompStaff(draft.uuid, COMP_USERS.stranger)).resolves.toMatchObject({ role: 'host' });
    expect(await compQueries.compSetup(null, { compUuid: draft.uuid }, ownerOfB())).toMatchObject({
      viewerRole: 'host',
      gymUuid: gymOfB.uuid,
    });
    // A's old uuid lists the same comps: it resolves to B.
    expect(
      (await compQueries.gymComps(null, { gymUuid: seed.gym.uuid }, ownerOfB())).map((summary) => summary.uuid),
    ).toEqual([scheduled.uuid, draft.uuid]);
  });

  it("falls back to the board's gym once gym A is deleted without a merge", async () => {
    const { comp } = await createCompWithCategory(seed);
    const gymOfB = await gymB();
    await moveCompBoardTo(gymOfB.id);
    await deleteGymA(null);

    await expect(requireCompStaff(comp.uuid, COMP_USERS.stranger)).resolves.toMatchObject({ role: 'host' });
    expect(
      (await compQueries.gymComps(null, { gymUuid: gymOfB.uuid }, ownerOfB())).map((summary) => summary.uuid),
    ).toEqual([comp.uuid]);
  });
});
