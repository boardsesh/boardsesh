import { describe, it, expect, beforeEach, afterEach } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import { db } from '../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { compMutations, compQueries, requireCompStaff } from '../graphql/resolvers/comps';
import {
  COMP_USERS,
  anonCtx,
  authCtx,
  createCompWithCategory,
  insertClimb,
  insertPlaylist,
  restoreGymCompsFlag,
  seedCompWorld,
  setCategoryStatus,
  setCompStatus,
  setGymCompsFlag,
  setRungState,
  type CompSeed,
} from './helpers/comps-fixtures';

/**
 * Who may read and change a comp's setup (docs/product/gym-comps.md, "Roles"),
 * the `gym-comps` flag, and the split between the staff shape and the public
 * one: hosts (gym owner, admins, editors) change setup, judges only read it,
 * everyone else sees a draft as nothing and a scheduled comp without its
 * upcoming rungs.
 */

let seed: CompSeed;

beforeEach(async () => {
  seed = await seedCompWorld();
});

afterEach(() => {
  restoreGymCompsFlag();
});

const owner = () => authCtx(COMP_USERS.owner);

describe('the gym-comps flag', () => {
  it('refuses writes and hides reads while off', async () => {
    const { comp } = await createCompWithCategory(seed);
    setGymCompsFlag(false);

    await expect(
      compMutations.createComp(
        null,
        { input: { gymUuid: seed.gym.uuid, boardUuid: seed.board.uuid, name: 'Off' } },
        owner(),
      ),
    ).rejects.toMatchObject({ extensions: { code: 'FEATURE_DISABLED' } });
    await expect(
      compMutations.updateComp(null, { input: { compUuid: comp.uuid, name: 'Renamed' } }, owner()),
    ).rejects.toMatchObject({ extensions: { code: 'FEATURE_DISABLED' } });

    expect(await compQueries.gymComps(null, { gymUuid: seed.gym.uuid }, owner())).toEqual([]);
    expect(await compQueries.compSetup(null, { compUuid: comp.uuid }, owner())).toBeNull();
    await setCompStatus(comp.uuid, 'scheduled');
    expect(await compQueries.comp(null, { compUuid: comp.uuid }, anonCtx())).toBeNull();
  });
});

describe('creating a comp', () => {
  it('lets the gym owner and an editor create one on a board of the gym', async () => {
    const byOwner = await compMutations.createComp(
      null,
      { input: { gymUuid: seed.gym.uuid, boardUuid: seed.board.uuid, name: 'Owner comp' } },
      owner(),
    );
    expect(byOwner).toMatchObject({ status: 'draft', viewerRole: 'host', boardUuid: seed.board.uuid, revision: 0 });

    const byEditor = await compMutations.createComp(
      null,
      { input: { gymUuid: seed.gym.uuid, boardUuid: seed.board.uuid, name: 'Editor comp' } },
      authCtx(COMP_USERS.editor),
    );
    expect(byEditor.gymUuid).toBe(seed.gym.uuid);
  });

  it('refuses a plain member, a stranger and a signed-out caller', async () => {
    const input = { gymUuid: seed.gym.uuid, boardUuid: seed.board.uuid, name: 'Nope' };
    await expect(compMutations.createComp(null, { input }, authCtx(COMP_USERS.member))).rejects.toMatchObject({
      extensions: { code: 'FORBIDDEN' },
    });
    await expect(compMutations.createComp(null, { input }, authCtx(COMP_USERS.stranger))).rejects.toMatchObject({
      extensions: { code: 'FORBIDDEN' },
    });
    await expect(compMutations.createComp(null, { input }, anonCtx())).rejects.toThrow(/Authentication required/);
    expect(await db.select().from(dbSchema.comps)).toHaveLength(0);
  });

  it('refuses a board that belongs to another gym', async () => {
    await expect(
      compMutations.createComp(
        null,
        { input: { gymUuid: seed.gym.uuid, boardUuid: seed.otherGymBoard.uuid, name: 'Wrong wall' } },
        owner(),
      ),
    ).rejects.toMatchObject({ extensions: { code: 'BAD_USER_INPUT' } });
  });

  it('refuses a sign-up link that is not https', async () => {
    await expect(
      compMutations.createComp(
        null,
        {
          input: {
            gymUuid: seed.gym.uuid,
            boardUuid: seed.board.uuid,
            name: 'Link',
            registrationUrl: 'javascript:alert(1)',
          },
        },
        owner(),
      ),
    ).rejects.toThrow(/Sign-up link/);
  });
});

describe('hosts and judges', () => {
  it('gives the gym editor the host role and a stranger nothing', async () => {
    const { comp } = await createCompWithCategory(seed);
    await expect(requireCompStaff(comp.uuid, COMP_USERS.editor)).resolves.toMatchObject({ role: 'host' });
    await expect(requireCompStaff(comp.uuid, COMP_USERS.member)).rejects.toMatchObject({
      extensions: { code: 'NOT_FOUND' },
    });
    await expect(requireCompStaff(comp.uuid, COMP_USERS.stranger)).rejects.toMatchObject({
      extensions: { code: 'NOT_FOUND' },
    });
  });

  it('lets a judge read setup but change none of it', async () => {
    const { comp, category } = await createCompWithCategory(seed);
    const withJudge = await compMutations.addCompJudge(
      null,
      { compUuid: comp.uuid, userId: COMP_USERS.judge },
      owner(),
    );
    expect(withJudge.judges.map((judge) => judge.userId)).toEqual([COMP_USERS.judge]);

    const judge = authCtx(COMP_USERS.judge);
    await expect(requireCompStaff(comp.uuid, COMP_USERS.judge)).resolves.toMatchObject({ role: 'judge' });
    const judgeView = await compQueries.compSetup(null, { compUuid: comp.uuid }, judge);
    expect(judgeView).toMatchObject({ uuid: comp.uuid, viewerRole: 'judge' });

    // Thunks, so each write starts only when its expectation is ready to catch it.
    const judgeWrites = [
      () => compMutations.updateComp(null, { input: { compUuid: comp.uuid, name: 'Judge edit' } }, judge),
      () => compMutations.addCompCategory(null, { input: { compUuid: comp.uuid, name: 'B', angle: 40 } }, judge),
      () => compMutations.addCompDivision(null, { input: { categoryUuid: category.uuid, name: 'Open' } }, judge),
      () => compMutations.addCompJudge(null, { compUuid: comp.uuid, userId: COMP_USERS.stranger }, judge),
      () => compMutations.cancelComp(null, { compUuid: comp.uuid }, judge),
    ];
    for (const write of judgeWrites) {
      await expect(write()).rejects.toMatchObject({ extensions: { code: 'FORBIDDEN' } });
    }

    await compMutations.removeCompJudge(null, { compUuid: comp.uuid, userId: COMP_USERS.judge }, owner());
    expect(await compQueries.compSetup(null, { compUuid: comp.uuid }, judge)).toBeNull();
  });

  it('answers a stranger as if the comp did not exist', async () => {
    const { comp, category } = await createCompWithCategory(seed);
    const stranger = authCtx(COMP_USERS.stranger);
    expect(await compQueries.compSetup(null, { compUuid: comp.uuid }, stranger)).toBeNull();
    expect(await compQueries.compSetup(null, { compUuid: comp.uuid }, anonCtx())).toBeNull();
    await expect(
      compMutations.addCompDivision(null, { input: { categoryUuid: category.uuid, name: 'Open' } }, stranger),
    ).rejects.toMatchObject({ extensions: { code: 'NOT_FOUND' } });
  });
});

describe("a gym's comp list", () => {
  it('shows staff every comp and visitors only scheduled, live and finished ones', async () => {
    const { comp: draft } = await createCompWithCategory(seed);
    const { comp: scheduled } = await createCompWithCategory(seed, { startsAt: '2027-01-09T05:00:00Z' });
    await compMutations.scheduleComp(null, { compUuid: scheduled.uuid }, owner());
    await compMutations.addCompJudge(null, { compUuid: draft.uuid, userId: COMP_USERS.judge }, owner());

    const forOwner = await compQueries.gymComps(null, { gymUuid: seed.gym.uuid }, owner());
    expect(forOwner.map((summary) => summary.uuid).sort()).toEqual([draft.uuid, scheduled.uuid].sort());
    expect(forOwner.every((summary) => summary.viewerRole === 'host')).toBe(true);
    // Soonest first, an unset start last.
    expect(forOwner[0].uuid).toBe(scheduled.uuid);

    const forStranger = await compQueries.gymComps(null, { gymUuid: seed.gym.uuid }, authCtx(COMP_USERS.stranger));
    expect(forStranger).toEqual([
      expect.objectContaining({ uuid: scheduled.uuid, viewerRole: null, categoryCount: 1 }),
    ]);
    const forAnon = await compQueries.gymComps(null, { gymUuid: seed.gym.uuid }, anonCtx());
    expect(forAnon.map((summary) => summary.uuid)).toEqual([scheduled.uuid]);

    const forJudge = await compQueries.gymComps(null, { gymUuid: seed.gym.uuid }, authCtx(COMP_USERS.judge));
    expect(forJudge.find((summary) => summary.uuid === draft.uuid)?.viewerRole).toBe('judge');
  });

  it("lists a merged gym's comps on the gym it merged into, run by that gym's staff", async () => {
    const { comp } = await createCompWithCategory(seed, { startsAt: '2027-01-09T05:00:00Z' });
    await compMutations.scheduleComp(null, { compUuid: comp.uuid }, owner());
    // Merge the comp's gym into the other gym the way the merge does: boards move, comps stay.
    const [{ survivorId }] = await db
      .select({ survivorId: dbSchema.userBoards.gymId })
      .from(dbSchema.userBoards)
      .where(eq(dbSchema.userBoards.id, seed.otherGymBoard.id));
    const [survivor] = await db.select().from(dbSchema.gyms).where(eq(dbSchema.gyms.id, survivorId!));
    await db.update(dbSchema.userBoards).set({ gymId: survivor.id }).where(eq(dbSchema.userBoards.id, seed.board.id));
    await db
      .update(dbSchema.gyms)
      .set({ mergedIntoGymId: survivor.id, deletedAt: new Date() })
      .where(eq(dbSchema.gyms.id, seed.gym.id));

    const forAnon = await compQueries.gymComps(null, { gymUuid: survivor.uuid }, anonCtx());
    expect(forAnon.map((summary) => summary.uuid)).toEqual([comp.uuid]);
    // The surviving gym's owner hosts it now.
    await expect(requireCompStaff(comp.uuid, COMP_USERS.stranger)).resolves.toMatchObject({ role: 'host' });
  });
});

describe('the public comp shape', () => {
  it('never sends a rung before it is lit, nor a name without consent', async () => {
    const { comp, category } = await createCompWithCategory(seed, { startsAt: '2027-01-09T05:00:00Z' });
    const climbUuids = [
      await insertClimb({ name: 'Rung one' }),
      await insertClimb({ name: 'Rung two' }),
      await insertClimb({ name: 'Rung three' }),
    ];
    const playlist = await insertPlaylist(COMP_USERS.owner, climbUuids);
    const imported = await compMutations.importCompLadder(
      null,
      { input: { categoryUuid: category.uuid, playlistUuid: playlist.uuid } },
      owner(),
    );
    const withDivision = await compMutations.addCompDivision(
      null,
      { input: { categoryUuid: category.uuid, name: 'Open' } },
      owner(),
    );
    const divisionUuid = withDivision.categories[0].divisions[0].uuid;
    await compMutations.addCompEntrants(
      null,
      { input: { categoryUuid: category.uuid, nameConsent: true, entrants: [{ divisionUuid, screenName: 'Jo P' }] } },
      owner(),
    );
    await compMutations.addCompEntrant(
      null,
      { input: { categoryUuid: category.uuid, divisionUuid, screenName: 'Private Pat', nameConsent: false } },
      owner(),
    );

    // A draft is nobody's but its staff's.
    expect(await compQueries.comp(null, { compUuid: comp.uuid }, anonCtx())).toBeNull();
    await compMutations.scheduleComp(null, { compUuid: comp.uuid }, owner());

    const beforeStart = await compQueries.comp(null, { compUuid: comp.uuid }, anonCtx());
    expect(beforeStart?.categories[0].revealedRungs).toEqual([]);
    expect(beforeStart?.categories[0].entrants.map((entrant) => entrant.screenName)).toEqual(['Jo P', null]);
    expect(JSON.stringify(beforeStart)).not.toContain('Rung one');
    expect(JSON.stringify(beforeStart)).not.toContain('Private Pat');

    // What a later slice does when it lights the first rung.
    const [firstRung, secondRung] = imported.comp.categories[0].rungs;
    await setCategoryStatus(category.uuid, 'live');
    await setRungState(firstRung.uuid, 'done');
    await setRungState(secondRung.uuid, 'live');
    const midComp = await compQueries.comp(null, { compUuid: comp.uuid }, authCtx(COMP_USERS.stranger));
    expect(midComp?.categories[0].revealedRungs.map((rung) => rung.climbName)).toEqual(['Rung one', 'Rung two']);
    expect(JSON.stringify(midComp)).not.toContain('Rung three');

    // Staff still read the whole ladder.
    const staffView = await compQueries.compSetup(null, { compUuid: comp.uuid }, owner());
    expect(staffView?.categories[0].rungs.map((rung) => rung.state)).toEqual(['done', 'live', 'pending']);
  });
});

describe('cancelling', () => {
  it('cancels a draft, then refuses setup writes', async () => {
    const { comp, category } = await createCompWithCategory(seed);
    const cancelled = await compMutations.cancelComp(null, { compUuid: comp.uuid }, owner());
    expect(cancelled.status).toBe('cancelled');
    // A retried cancel is fine.
    await expect(compMutations.cancelComp(null, { compUuid: comp.uuid }, owner())).resolves.toMatchObject({
      status: 'cancelled',
    });
    await expect(
      compMutations.addCompDivision(null, { input: { categoryUuid: category.uuid, name: 'Open' } }, owner()),
    ).rejects.toMatchObject({ extensions: { code: 'CONFLICT' } });
    await expect(
      compMutations.updateComp(null, { input: { compUuid: comp.uuid, name: 'Back' } }, owner()),
    ).rejects.toMatchObject({ extensions: { code: 'CONFLICT' } });
  });

  it('refuses to cancel a comp that has started', async () => {
    const { comp } = await createCompWithCategory(seed);
    await setCompStatus(comp.uuid, 'live');
    await expect(compMutations.cancelComp(null, { compUuid: comp.uuid }, owner())).rejects.toMatchObject({
      extensions: { code: 'CONFLICT' },
    });
  });
});
