import { describe, it, expect, beforeEach, afterEach } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import type { GraphQLError } from 'graphql';
import * as dbSchema from '@boardsesh/db/schema';
import { CATEGORY_STATUSES, type CategoryStatus } from '@boardsesh/comp-scoring';
import { db } from '../db/client';
import { compMutations } from '../graphql/resolvers/comps';
import { isUniqueViolation } from '../utils/postgres-errors';
import {
  COMP_USERS,
  authCtx,
  categoryOf,
  createCompWithCategory,
  insertClimb,
  insertPlaylist,
  restoreGymCompsFlag,
  seedCompWorld,
  setCategoryStatus,
  setRungState,
  type CompSeed,
} from './helpers/comps-fixtures';

/**
 * Entrants (docs/product/gym-comps.md, "Entrants"): which write works in which
 * category status and for whom, that none of them moves the category's
 * revision (the token slice 3's control moves compare and set), and the
 * one-entry-per-account rule.
 */

let seed: CompSeed;
const owner = () => authCtx(COMP_USERS.owner);
const judge = () => authCtx(COMP_USERS.judge);

beforeEach(async () => {
  seed = await seedCompWorld();
});

afterEach(() => {
  restoreGymCompsFlag();
});

/** A draft category with a one-climb ladder, divisions Women and Open, and a judge on the comp. */
async function categoryWithDivisions() {
  const { comp, category } = await createCompWithCategory(seed);
  const playlist = await insertPlaylist(COMP_USERS.owner, [await insertClimb({ name: 'R1' })]);
  await compMutations.importCompLadder(
    null,
    { input: { categoryUuid: category.uuid, playlistUuid: playlist.uuid } },
    owner(),
  );
  await compMutations.addCompDivision(null, { input: { categoryUuid: category.uuid, name: 'Women' } }, owner());
  await compMutations.addCompJudge(null, { compUuid: comp.uuid, userId: COMP_USERS.judge }, owner());
  const withDivisions = await compMutations.addCompDivision(
    null,
    { input: { categoryUuid: category.uuid, name: 'Open' } },
    owner(),
  );
  const [women, open] = categoryOf(withDivisions, category.uuid).divisions;
  return { categoryUuid: category.uuid, women: women.uuid, open: open.uuid };
}

async function addRoster(categoryUuid: string, divisionUuid: string, names: string[]) {
  const comp = await compMutations.addCompEntrants(
    null,
    { input: { categoryUuid, nameConsent: true, entrants: names.map((screenName) => ({ divisionUuid, screenName })) } },
    owner(),
  );
  return categoryOf(comp, categoryUuid).entrants;
}

async function categoryRevision(categoryUuid: string): Promise<number> {
  const [row] = await db
    .select({ revision: dbSchema.compCategories.revision })
    .from(dbSchema.compCategories)
    .where(eq(dbSchema.compCategories.uuid, categoryUuid));
  return row.revision;
}

const OPEN: readonly CategoryStatus[] = ['draft', 'ready', 'live', 'paused'];
const BEFORE_START: readonly CategoryStatus[] = ['draft', 'ready'];

/** Where each entrant write is allowed. Everywhere else it is refused with CONFLICT. */
const ALLOWED_IN = {
  runningOrder: OPEN,
  rename: OPEN,
  checkInByHost: OPEN,
  noShowByJudge: OPEN,
  changeDivision: BEFORE_START,
  add: OPEN,
  remove: BEFORE_START,
} as const;

describe('entrant writes by category status', () => {
  it.each(CATEGORY_STATUSES)('in a %s category, and never moving its revision', async (status) => {
    const { categoryUuid, women, open } = await categoryWithDivisions();
    const [ana, ben] = await addRoster(categoryUuid, open, ['Ana', 'Ben']);
    const revisionBefore = await categoryRevision(categoryUuid);
    await setCategoryStatus(categoryUuid, status);

    // In this order, so each attempt still names every climber there is.
    const attempts: Record<keyof typeof ALLOWED_IN, () => Promise<unknown>> = {
      runningOrder: () =>
        compMutations.setCompRunningOrder(null, { categoryUuid, entrantUuids: [ben.uuid, ana.uuid] }, owner()),
      rename: () =>
        compMutations.updateCompEntrant(null, { input: { entrantUuid: ana.uuid, screenName: 'Ana B' } }, owner()),
      checkInByHost: () =>
        compMutations.setCompEntrantStatus(null, { entrantUuid: ana.uuid, status: 'checked_in' }, owner()),
      noShowByJudge: () =>
        compMutations.setCompEntrantStatus(null, { entrantUuid: ben.uuid, status: 'no_show' }, judge()),
      changeDivision: () =>
        compMutations.updateCompEntrant(null, { input: { entrantUuid: ben.uuid, divisionUuid: women } }, owner()),
      add: () =>
        compMutations.addCompEntrant(
          null,
          { input: { categoryUuid, divisionUuid: open, screenName: 'Late entry', nameConsent: true } },
          owner(),
        ),
      remove: () => compMutations.removeCompEntrant(null, { entrantUuid: ben.uuid }, owner()),
    };
    const outcomes: Record<string, string> = {};
    const expected: Record<string, string> = {};
    for (const [write, attempt] of Object.entries(attempts)) {
      outcomes[write] = await attempt().then(
        () => 'ok',
        (error: GraphQLError) => {
          const code = error.extensions?.code;
          return typeof code === 'string' ? code : error.message;
        },
      );
      const allowedIn: readonly CategoryStatus[] = ALLOWED_IN[write as keyof typeof ALLOWED_IN];
      expected[write] = allowedIn.includes(status) ? 'ok' : 'CONFLICT';
    }
    expect(outcomes).toEqual(expected);
    expect(await categoryRevision(categoryUuid)).toBe(revisionBefore);
  });
});

describe('entrants', () => {
  it('pastes a roster, keeps names to 16 characters and sets the running order', async () => {
    const { categoryUuid, women, open } = await categoryWithDivisions();
    await expect(
      compMutations.addCompEntrant(
        null,
        { input: { categoryUuid, divisionUuid: open, screenName: 'Seventeen chars!!', nameConsent: true } },
        owner(),
      ),
    ).rejects.toThrow(/longer than 16/);

    const pasted = await compMutations.addCompEntrants(
      null,
      {
        input: {
          categoryUuid,
          nameConsent: true,
          entrants: [
            { divisionUuid: women, screenName: '  Ana  ' },
            { divisionUuid: open, screenName: 'Ben' },
            { divisionUuid: open, screenName: 'Cai' },
          ],
        },
      },
      owner(),
    );
    const entrants = categoryOf(pasted, categoryUuid).entrants;
    expect(entrants.map((entrant) => [entrant.screenName, entrant.runningOrder, entrant.nameConsent])).toEqual([
      ['Ana', 1, true],
      ['Ben', 2, true],
      ['Cai', 3, true],
    ]);

    const reordered = await compMutations.setCompRunningOrder(
      null,
      { categoryUuid, entrantUuids: [entrants[2].uuid, entrants[0].uuid, entrants[1].uuid] },
      owner(),
    );
    expect(categoryOf(reordered, categoryUuid).entrants.map((entrant) => entrant.screenName)).toEqual([
      'Cai',
      'Ana',
      'Ben',
    ]);

    const removed = await compMutations.removeCompEntrant(null, { entrantUuid: entrants[2].uuid }, owner());
    expect(
      categoryOf(removed, categoryUuid).entrants.map((entrant) => [entrant.screenName, entrant.runningOrder]),
    ).toEqual([
      ['Ana', 1],
      ['Ben', 2],
    ]);
    await expect(compMutations.deleteCompDivision(null, { divisionUuid: women }, owner())).rejects.toMatchObject({
      extensions: { code: 'CONFLICT' },
    });
  });

  it('takes late entries on the day until their start rung is lit', async () => {
    const { categoryUuid, open } = await categoryWithDivisions();
    const [ana] = await addRoster(categoryUuid, open, ['Ana']);
    await setCategoryStatus(categoryUuid, 'live');
    await expect(
      compMutations.setCompEntrantStatus(null, { entrantUuid: ana.uuid, status: 'withdrawn' }, owner()),
    ).rejects.toThrow(/Status must be registered, checked_in, no_show/);

    const withLateEntry = await compMutations.addCompEntrant(
      null,
      { input: { categoryUuid, divisionUuid: open, screenName: 'Late entry', nameConsent: true } },
      owner(),
    );
    expect(categoryOf(withLateEntry, categoryUuid).entrants.map((entrant) => entrant.runningOrder)).toEqual([1, 2]);
    await setRungState(categoryOf(withLateEntry, categoryUuid).rungs[0].uuid, 'live');
    await expect(
      compMutations.addCompEntrant(
        null,
        { input: { categoryUuid, divisionUuid: open, screenName: 'Too late', nameConsent: true } },
        owner(),
      ),
    ).rejects.toThrow(/has started/);
  });

  it('lets a judge check climbers in and nothing else about them', async () => {
    const { categoryUuid, open } = await categoryWithDivisions();
    const [ana] = await addRoster(categoryUuid, open, ['Ana']);
    await setCategoryStatus(categoryUuid, 'live');

    const checkedIn = await compMutations.setCompEntrantStatus(
      null,
      { entrantUuid: ana.uuid, status: 'checked_in' },
      judge(),
    );
    expect(checkedIn.viewerRole).toBe('judge');
    expect(categoryOf(checkedIn, categoryUuid).entrants[0].status).toBe('checked_in');

    const judgeWrites = [
      () =>
        compMutations.addCompEntrant(
          null,
          { input: { categoryUuid, divisionUuid: open, screenName: 'Judge add', nameConsent: true } },
          judge(),
        ),
      () => compMutations.updateCompEntrant(null, { input: { entrantUuid: ana.uuid, screenName: 'Judge' } }, judge()),
      () => compMutations.setCompRunningOrder(null, { categoryUuid, entrantUuids: [ana.uuid] }, judge()),
    ];
    for (const write of judgeWrites) {
      await expect(write()).rejects.toMatchObject({ extensions: { code: 'FORBIDDEN' } });
    }
    // A stranger is still told the comp does not exist.
    await expect(
      compMutations.setCompEntrantStatus(
        null,
        { entrantUuid: ana.uuid, status: 'no_show' },
        authCtx(COMP_USERS.stranger),
      ),
    ).rejects.toMatchObject({ extensions: { code: 'NOT_FOUND' } });
  });

  it('holds one entry per account in a category, and any number of typed ones', async () => {
    const { categoryUuid, open } = await categoryWithDivisions();
    const [ana, ben] = await addRoster(categoryUuid, open, ['Ana', 'Ben']);
    await db
      .update(dbSchema.compEntrants)
      .set({ userId: COMP_USERS.member })
      .where(eq(dbSchema.compEntrants.uuid, ana.uuid));
    const failure = await db
      .update(dbSchema.compEntrants)
      .set({ userId: COMP_USERS.member })
      .where(eq(dbSchema.compEntrants.uuid, ben.uuid))
      .then(
        () => null,
        (error: unknown) => error,
      );
    expect(isUniqueViolation(failure, 'comp_entrants_category_user_idx')).toBe(true);
  });
});
