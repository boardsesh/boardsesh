import { describe, it, expect, beforeEach, afterEach } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { compMutations } from '../graphql/resolvers/comps';
import {
  COMP_USERS,
  authCtx,
  categoryOf,
  createCompWithCategory,
  gradeNameFor,
  insertClimb,
  insertPlaylist,
  restoreGymCompsFlag,
  seedCompWorld,
  setCategoryStatus,
  setRungState,
  type CompSeed,
} from './helpers/comps-fixtures';

/**
 * Ladder, divisions, entrants and the draft-to-ready step
 * (docs/product/gym-comps.md): a ladder is a copy of a playlist taken once,
 * the ready step checks the category can run, and each write keeps to the
 * category status it is allowed in.
 */

let seed: CompSeed;
const owner = () => authCtx(COMP_USERS.owner);

beforeEach(async () => {
  seed = await seedCompWorld();
});

afterEach(() => {
  restoreGymCompsFlag();
});

async function importLadder(categoryUuid: string, playlistUuid: string, replace?: boolean) {
  return compMutations.importCompLadder(null, { input: { categoryUuid, playlistUuid, replace } }, owner());
}

describe('importing a ladder from a playlist', () => {
  it('copies fitting climbs in playlist order with the grade at the category angle', async () => {
    const gradeAt40 = await gradeNameFor(16, '6b/V4');
    const { category } = await createCompWithCategory(seed);
    const first = await insertClimb({
      name: 'First',
      grades: [
        { angle: 40, difficulty: 15.6 },
        { angle: 25, difficulty: 12 },
      ],
    });
    const otherLayout = await insertClimb({ name: 'Other layout', layoutId: 99 });
    const someoneElsesDraft = await insertClimb({ name: 'Hidden draft', draftOwnerId: COMP_USERS.stranger });
    const ownDraft = await insertClimb({ name: 'Own draft', draftOwnerId: COMP_USERS.owner });
    const playlist = await insertPlaylist(COMP_USERS.owner, [first, otherLayout, someoneElsesDraft, ownDraft]);

    const result = await importLadder(category.uuid, playlist.uuid);
    expect(result).toMatchObject({ imported: 2, skipped: 2 });
    const rungs = categoryOf(result.comp, category.uuid).rungs;
    expect(rungs.map((rung) => [rung.position, rung.climbName, rung.gradeLabel, rung.mirrored, rung.state])).toEqual([
      [1, 'First', gradeAt40, false, 'pending'],
      [2, 'Own draft', null, false, 'pending'],
    ]);
  });

  it('keeps the ladder when the playlist changes afterwards', async () => {
    const { category } = await createCompWithCategory(seed);
    const kept = await insertClimb({ name: 'Kept' });
    const removedLater = await insertClimb({ name: 'Removed later' });
    const playlist = await insertPlaylist(COMP_USERS.owner, [kept, removedLater]);
    await importLadder(category.uuid, playlist.uuid);

    await db.delete(dbSchema.playlistClimbs).where(eq(dbSchema.playlistClimbs.playlistId, playlist.id));
    await db.insert(dbSchema.playlistClimbs).values({
      playlistId: playlist.id,
      climbUuid: await insertClimb({ name: 'Added later' }),
      position: 0,
    });
    await db.delete(dbSchema.playlists).where(eq(dbSchema.playlists.id, playlist.id));

    const rows = await db.select({ climbUuid: dbSchema.compRungs.climbUuid }).from(dbSchema.compRungs);
    expect(rows.map((row) => row.climbUuid).sort()).toEqual([kept, removedLater].sort());
  });

  it("refuses a playlist the caller can't read and skips climbs already on the ladder", async () => {
    const { category } = await createCompWithCategory(seed);
    const climb = await insertClimb({ name: 'Once' });
    const strangersPlaylist = await insertPlaylist(COMP_USERS.stranger, [climb]);
    await expect(importLadder(category.uuid, strangersPlaylist.uuid)).rejects.toThrow(/access denied/);

    const ownPlaylist = await insertPlaylist(COMP_USERS.owner, [climb]);
    await importLadder(category.uuid, ownPlaylist.uuid);
    const again = await importLadder(category.uuid, ownPlaylist.uuid);
    expect(again).toMatchObject({ imported: 0, skipped: 1 });

    const replaced = await importLadder(category.uuid, ownPlaylist.uuid, true);
    expect(replaced.imported).toBe(1);
    expect(categoryOf(replaced.comp, category.uuid).rungs).toHaveLength(1);
  });
});

describe('editing the ladder', () => {
  it('reorders, adds a spare, and removes a rung while keeping division starts on their climb', async () => {
    const { category } = await createCompWithCategory(seed);
    const climbs = [
      await insertClimb({ name: 'A' }),
      await insertClimb({ name: 'B' }),
      await insertClimb({ name: 'C' }),
    ];
    const { comp } = await importLadder(category.uuid, (await insertPlaylist(COMP_USERS.owner, climbs)).uuid);
    const [rungA, rungB, rungC] = categoryOf(comp, category.uuid).rungs;

    const reordered = await compMutations.reorderCompRungs(
      null,
      { categoryUuid: category.uuid, rungUuids: [rungC.uuid, rungA.uuid, rungB.uuid] },
      owner(),
    );
    expect(categoryOf(reordered, category.uuid).rungs.map((rung) => rung.climbName)).toEqual(['C', 'A', 'B']);
    await expect(
      compMutations.reorderCompRungs(null, { categoryUuid: category.uuid, rungUuids: [rungA.uuid] }, owner()),
    ).rejects.toMatchObject({ extensions: { code: 'BAD_USER_INPUT' } });

    const spareClimb = await insertClimb({ name: 'Spare for A', grades: [{ angle: 40, difficulty: 16 }] });
    const withSpare = await compMutations.addCompSpareRung(
      null,
      { input: { rungUuid: rungA.uuid, climbUuid: spareClimb, mirrored: true } },
      owner(),
    );
    const spare = categoryOf(withSpare, category.uuid).rungs.find((rung) => rung.spareOfRungUuid === rungA.uuid);
    expect(spare).toMatchObject({ position: 2, mirrored: true, climbName: 'Spare for A' });
    await expect(
      compMutations.addCompSpareRung(null, { input: { rungUuid: rungB.uuid, climbUuid: spareClimb } }, owner()),
    ).rejects.toThrow(/already on this ladder/);

    // Division starting on B (position 3), then remove C (position 1): B is now 2.
    await compMutations.addCompDivision(
      null,
      { input: { categoryUuid: category.uuid, name: 'Open', startRungPosition: 3 } },
      owner(),
    );
    const afterRemove = await compMutations.removeCompRung(null, { rungUuid: rungC.uuid }, owner());
    const ladder = categoryOf(afterRemove, category.uuid);
    expect(ladder.rungs.map((rung) => [rung.climbName, rung.position])).toEqual([
      ['A', 1],
      ['Spare for A', 1],
      ['B', 2],
    ]);
    expect(ladder.divisions[0].startRungPosition).toBe(2);

    // Removing A takes its spare with it.
    const afterRemoveA = await compMutations.removeCompRung(null, { rungUuid: rungA.uuid }, owner());
    expect(categoryOf(afterRemoveA, category.uuid).rungs.map((rung) => rung.climbName)).toEqual(['B']);
  });

  it('reads every grade label again when the angle changes', async () => {
    const gradeAt25 = await gradeNameFor(12, '6a/V3');
    const { category } = await createCompWithCategory(seed);
    const climb = await insertClimb({ name: 'Steep', grades: [{ angle: 25, difficulty: 12 }] });
    await importLadder(category.uuid, (await insertPlaylist(COMP_USERS.owner, [climb])).uuid);
    const updated = await compMutations.updateCompCategory(
      null,
      { input: { categoryUuid: category.uuid, angle: 25 } },
      owner(),
    );
    expect(categoryOf(updated, category.uuid)).toMatchObject({ angle: 25, rungs: [{ gradeLabel: gradeAt25 }] });
    await expect(
      compMutations.updateCompCategory(null, { input: { categoryUuid: category.uuid, angle: -20 } }, owner()),
    ).rejects.toThrow();
  });
});

describe('ready', () => {
  it('needs a rung, a division, and every start on the ladder', async () => {
    const { category } = await createCompWithCategory(seed);
    const ready = () => compMutations.setCompCategoryReady(null, { categoryUuid: category.uuid, ready: true }, owner());
    await expect(ready()).rejects.toThrow(/at least one climb/);

    await importLadder(
      category.uuid,
      (await insertPlaylist(COMP_USERS.owner, [await insertClimb({ name: 'R1' })])).uuid,
    );
    await expect(ready()).rejects.toThrow(/at least one division/);

    const withDivision = await compMutations.addCompDivision(
      null,
      { input: { categoryUuid: category.uuid, name: 'Women', startRungPosition: 2 } },
      owner(),
    );
    await expect(ready()).rejects.toThrow(/starts on climb 2, but the ladder has 1/);

    const divisionUuid = categoryOf(withDivision, category.uuid).divisions[0].uuid;
    await compMutations.updateCompDivision(null, { input: { divisionUuid, startRungPosition: 1 } }, owner());
    const readied = await ready();
    expect(categoryOf(readied, category.uuid)).toMatchObject({ status: 'ready' });
    expect(categoryOf(readied, category.uuid).revision).toBeGreaterThan(category.revision);

    // Setup is closed while ready, and opens again back in draft.
    await expect(
      compMutations.addCompDivision(null, { input: { categoryUuid: category.uuid, name: 'Open' } }, owner()),
    ).rejects.toMatchObject({ extensions: { code: 'CONFLICT' } });
    const backToDraft = await compMutations.setCompCategoryReady(
      null,
      { categoryUuid: category.uuid, ready: false },
      owner(),
    );
    expect(categoryOf(backToDraft, category.uuid).status).toBe('draft');
  });

  it('schedules a comp only with a start time and a category', async () => {
    const created = await compMutations.createComp(
      null,
      { input: { gymUuid: seed.gym.uuid, boardUuid: seed.board.uuid, name: 'No time' } },
      owner(),
    );
    await expect(compMutations.scheduleComp(null, { compUuid: created.uuid }, owner())).rejects.toThrow(/start time/);
    await compMutations.updateComp(
      null,
      { input: { compUuid: created.uuid, startsAt: '2027-02-01T08:00:00+11:00' } },
      owner(),
    );
    await expect(compMutations.scheduleComp(null, { compUuid: created.uuid }, owner())).rejects.toThrow(/category/);
  });
});

describe('entrants', () => {
  async function categoryWithDivisions() {
    const { category } = await createCompWithCategory(seed);
    await importLadder(
      category.uuid,
      (await insertPlaylist(COMP_USERS.owner, [await insertClimb({ name: 'R1' })])).uuid,
    );
    await compMutations.addCompDivision(null, { input: { categoryUuid: category.uuid, name: 'Women' } }, owner());
    const comp = await compMutations.addCompDivision(
      null,
      { input: { categoryUuid: category.uuid, name: 'Open' } },
      owner(),
    );
    const [women, open] = categoryOf(comp, category.uuid).divisions;
    return { categoryUuid: category.uuid, women: women.uuid, open: open.uuid };
  }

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

  it('checks climbers in on the day and takes walk-ins until their start rung is lit', async () => {
    const { categoryUuid, open } = await categoryWithDivisions();
    const withAna = await compMutations.addCompEntrant(
      null,
      { input: { categoryUuid, divisionUuid: open, screenName: 'Ana', nameConsent: false } },
      owner(),
    );
    const ana = categoryOf(withAna, categoryUuid).entrants[0];
    const ladder = categoryOf(withAna, categoryUuid).rungs;

    await setCategoryStatus(categoryUuid, 'live');
    const checkedIn = await compMutations.setCompEntrantStatus(
      null,
      { entrantUuid: ana.uuid, status: 'checked_in' },
      owner(),
    );
    expect(categoryOf(checkedIn, categoryUuid).entrants[0].status).toBe('checked_in');
    await expect(
      compMutations.setCompEntrantStatus(null, { entrantUuid: ana.uuid, status: 'withdrawn' }, owner()),
    ).rejects.toThrow(/registered, checked_in or no_show/);
    await expect(
      compMutations.setCompRunningOrder(null, { categoryUuid, entrantUuids: [ana.uuid] }, owner()),
    ).rejects.toMatchObject({ extensions: { code: 'CONFLICT' } });

    // A walk-in before the first climb is lit, then none after.
    await compMutations.addCompEntrant(
      null,
      { input: { categoryUuid, divisionUuid: open, screenName: 'Walk-in', nameConsent: true } },
      owner(),
    );
    await setRungState(ladder[0].uuid, 'live');
    await expect(
      compMutations.addCompEntrant(
        null,
        { input: { categoryUuid, divisionUuid: open, screenName: 'Too late', nameConsent: true } },
        owner(),
      ),
    ).rejects.toThrow(/has started/);

    // A judge cannot check anyone in.
    await compMutations.addCompJudge(null, { compUuid: withAna.uuid, userId: COMP_USERS.judge }, owner());
    await expect(
      compMutations.setCompEntrantStatus(null, { entrantUuid: ana.uuid, status: 'no_show' }, authCtx(COMP_USERS.judge)),
    ).rejects.toMatchObject({ extensions: { code: 'FORBIDDEN' } });
  });
});
