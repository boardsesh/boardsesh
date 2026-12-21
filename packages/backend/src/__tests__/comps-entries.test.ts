import { describe, it, expect, beforeEach, afterEach, vi } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { compMutations, compQueries } from '../graphql/resolvers/comps';
import { signCompEntryClaim } from '../services/comp-logbook/claim-token';
import {
  COMP_USERS,
  anonCtx,
  authCtx,
  categoryOf,
  restoreGymCompsFlag,
  seedCompWorld,
  setCompStatus,
  setGymCompsFlag,
  type CompSeed,
} from './helpers/comps-fixtures';
import { control, fall, liveWorld, owner, score, judge, type LiveWorld } from './helpers/comps-live-fixtures';
import { COMP_CLIMBERS, insertCompClimbers, joinAs } from './helpers/comps-entry-fixtures';

/**
 * A climber's own comp entry (docs/product/gym-comps.md, "Joining a comp" and
 * "Claiming an entry"): joining, leaving, claiming a host-typed entry with a
 * judge's code, and the "you are in" read.
 */

let seed: CompSeed;

beforeEach(async () => {
  seed = await seedCompWorld();
  await insertCompClimbers();
});

afterEach(() => {
  vi.useRealTimers();
  restoreGymCompsFlag();
});

async function entrantRow(entrantUuid: string) {
  const [row] = await db.select().from(dbSchema.compEntrants).where(eq(dbSchema.compEntrants.uuid, entrantUuid));
  return row;
}

async function claimToken(entrantUuid: string, ctx = judge()): Promise<string> {
  return (await compMutations.createCompEntryClaimToken(null, { entrantUuid }, ctx)).token;
}

function claim(token: string, userId: string) {
  return compMutations.claimCompEntry(null, { token }, authCtx(userId));
}

describe('joinComp', () => {
  it('adds the caller as an entrant linked to their account, once per category', async () => {
    const world = await liveWorld(seed, { consenting: [] });
    const entry = await joinAs(COMP_CLIMBERS.ana, world, 'Ana', false);

    expect(entry).toMatchObject({
      compUuid: world.compUuid,
      categoryUuid: world.categoryUuid,
      divisionUuid: world.divisionUuid,
      screenName: 'Ana',
      nameConsent: false,
      runningOrder: 1,
      status: 'registered',
    });
    expect((await entrantRow(entry.entrantUuid)).userId).toBe(COMP_CLIMBERS.ana);
    await expect(joinAs(COMP_CLIMBERS.ana, world, 'Ana again')).rejects.toMatchObject({
      extensions: { code: 'CONFLICT' },
    });
    // Names follow the host's rules: 1 to 16 characters.
    await expect(joinAs(COMP_CLIMBERS.ben, world, 'A name far too long')).rejects.toThrow();
    expect((await joinAs(COMP_CLIMBERS.ben, world, 'Sixteen chars ok')).runningOrder).toBe(2);
  });

  it('is open while the comp is scheduled or live, never for a draft, finished or cancelled comp', async () => {
    const world = await liveWorld(seed, { consenting: [] });
    await setCompStatus(world.compUuid, 'draft');
    // A draft is its staff's alone: the climber reads "not found".
    await expect(joinAs(COMP_CLIMBERS.ana, world, 'Ana')).rejects.toMatchObject({
      extensions: { code: 'NOT_FOUND' },
    });
    for (const status of ['finished', 'cancelled'] as const) {
      await setCompStatus(world.compUuid, status);
      await expect(joinAs(COMP_CLIMBERS.ana, world, 'Ana')).rejects.toMatchObject({
        extensions: { code: 'CONFLICT' },
      });
    }
    await setCompStatus(world.compUuid, 'live');
    expect((await joinAs(COMP_CLIMBERS.ana, world, 'Ana')).status).toBe('registered');
  });

  it('takes a late entry only before the division’s first climb is lit, and none once over', async () => {
    const world = await liveWorld(seed, { consenting: ['Fay'] });
    // A division that starts at rung 2 still takes walk-ins while rung 1 is up.
    await compMutations.setCompCategoryReady(null, { categoryUuid: world.categoryUuid, ready: false }, owner());
    const withLate = await compMutations.addCompDivision(
      null,
      { input: { categoryUuid: world.categoryUuid, name: 'Late', startRungPosition: 2 } },
      owner(),
    );
    const lateDivision = categoryOf(withLate, world.categoryUuid).divisions.find((row) => row.name === 'Late')!;
    await compMutations.setCompCategoryReady(null, { categoryUuid: world.categoryUuid, ready: true }, owner());
    await control('startCompCategory', world.categoryUuid);

    await expect(joinAs(COMP_CLIMBERS.ana, world, 'Ana')).rejects.toMatchObject({ extensions: { code: 'CONFLICT' } });
    const late = await joinAs(COMP_CLIMBERS.ana, { ...world, divisionUuid: lateDivision.uuid }, 'Ana');
    expect(late.divisionUuid).toBe(lateDivision.uuid);

    await control('endCompCategory', world.categoryUuid);
    await expect(joinAs(COMP_CLIMBERS.ben, { ...world, divisionUuid: lateDivision.uuid }, 'Ben')).rejects.toMatchObject(
      { extensions: { code: 'CONFLICT' } },
    );
  });

  it('refuses a signed-out caller and everything while the flag is off', async () => {
    const world = await liveWorld(seed, { consenting: [] });
    const input = {
      categoryUuid: world.categoryUuid,
      divisionUuid: world.divisionUuid,
      screenName: 'Ana',
      nameConsent: true,
    };
    await expect(compMutations.joinComp(null, { input }, anonCtx())).rejects.toThrow();
    setGymCompsFlag(false);
    await expect(joinAs(COMP_CLIMBERS.ana, world, 'Ana')).rejects.toMatchObject({
      extensions: { code: 'FEATURE_DISABLED' },
    });
    await expect(
      compMutations.leaveComp(null, { categoryUuid: world.categoryUuid }, authCtx(COMP_CLIMBERS.ana)),
    ).rejects.toMatchObject({
      extensions: { code: 'FEATURE_DISABLED' },
    });
    expect(await compQueries.myCompEntries(null, { compUuid: world.compUuid }, authCtx(COMP_CLIMBERS.ana))).toEqual([]);
  });
});

describe('leaveComp', () => {
  async function leave(world: LiveWorld, userId: string) {
    return compMutations.leaveComp(null, { categoryUuid: world.categoryUuid }, authCtx(userId));
  }

  it('removes the entry before the category starts and closes the running order', async () => {
    const world = await liveWorld(seed, { consenting: [] });
    const ana = await joinAs(COMP_CLIMBERS.ana, world, 'Ana');
    const ben = await joinAs(COMP_CLIMBERS.ben, world, 'Ben');
    expect(await leave(world, COMP_CLIMBERS.ana)).toBe(true);
    expect(await entrantRow(ana.entrantUuid)).toBeUndefined();
    expect((await entrantRow(ben.entrantUuid)).runningOrder).toBe(1);
    expect(await leave(world, COMP_CLIMBERS.ana)).toBe(false);
  });

  it('refuses once the category has started, running, paused, finished or published', async () => {
    const world = await liveWorld(seed, { consenting: [] });
    const ana = await joinAs(COMP_CLIMBERS.ana, world, 'Ana');
    await control('startCompCategory', world.categoryUuid);
    await score(world.categoryUuid, [fall(ana.entrantUuid, world.rungs[0])]);
    const refused = { extensions: { code: 'CONFLICT' } };

    await expect(leave(world, COMP_CLIMBERS.ana)).rejects.toMatchObject(refused);
    await control('pauseCompCategory', world.categoryUuid);
    await expect(leave(world, COMP_CLIMBERS.ana)).rejects.toMatchObject(refused);
    await control('endCompCategory', world.categoryUuid);
    await expect(leave(world, COMP_CLIMBERS.ana)).rejects.toMatchObject(refused);
    await control('publishCompCategory', world.categoryUuid);
    await expect(leave(world, COMP_CLIMBERS.ana)).rejects.toMatchObject(refused);
    // The judges' record stays as it was.
    expect((await entrantRow(ana.entrantUuid)).status).toBe('registered');
    expect(await db.select().from(dbSchema.compScoreEvents)).toHaveLength(1);
    // Someone with no entry is simply told so.
    expect(await leave(world, COMP_CLIMBERS.ben)).toBe(false);
  });
});

describe('claim codes', () => {
  it('lets hosts and judges make a code, and nobody else', async () => {
    const world = await liveWorld(seed, { consenting: ['Fay'] });
    expect(await claimToken(world.entrants.Fay, judge())).toMatch(/^[\w-]+\.[\w-]+$/);
    expect(await claimToken(world.entrants.Fay, owner())).toBeTruthy();
    for (const userId of [COMP_USERS.member, COMP_USERS.stranger, COMP_CLIMBERS.ana]) {
      await expect(claimToken(world.entrants.Fay, authCtx(userId))).rejects.toMatchObject({
        extensions: { code: 'NOT_FOUND' },
      });
    }
    setGymCompsFlag(false);
    await expect(claimToken(world.entrants.Fay)).rejects.toMatchObject({ extensions: { code: 'FEATURE_DISABLED' } });
  });

  it('links a host-typed entry to the climber who scans the code, before, during or after the comp', async () => {
    const world = await liveWorld(seed, { consenting: ['Fay', 'Gus', 'Hal'] });
    const token = await claimToken(world.entrants.Fay, owner());
    const before = await claim(token, COMP_CLIMBERS.ana);
    expect(before).toMatchObject({ entrantUuid: world.entrants.Fay, screenName: 'Fay', nameConsent: true });
    expect((await entrantRow(world.entrants.Fay)).userId).toBe(COMP_CLIMBERS.ana);
    // Scanning the same code again answers the same entry.
    expect((await claim(token, COMP_CLIMBERS.ana)).entrantUuid).toBe(world.entrants.Fay);

    await control('startCompCategory', world.categoryUuid);
    await claim(await claimToken(world.entrants.Gus), COMP_CLIMBERS.ben);
    await control('endCompCategory', world.categoryUuid);
    await control('publishCompCategory', world.categoryUuid);
    await claim(await claimToken(world.entrants.Hal), COMP_CLIMBERS.cal);
    expect((await entrantRow(world.entrants.Hal)).userId).toBe(COMP_CLIMBERS.cal);
  });

  it('refuses an entry that already has an account, and a climber already in the category', async () => {
    const world = await liveWorld(seed, { consenting: ['Fay', 'Gus'] });
    const token = await claimToken(world.entrants.Fay);
    await claim(token, COMP_CLIMBERS.ana);
    await expect(claim(token, COMP_CLIMBERS.ben)).rejects.toMatchObject({ extensions: { code: 'CONFLICT' } });
    await expect(claimToken(world.entrants.Fay)).rejects.toMatchObject({ extensions: { code: 'CONFLICT' } });

    await joinAs(COMP_CLIMBERS.cal, world, 'Cal');
    await expect(claim(await claimToken(world.entrants.Gus), COMP_CLIMBERS.cal)).rejects.toMatchObject({
      extensions: { code: 'CONFLICT' },
    });
    expect((await entrantRow(world.entrants.Gus)).userId).toBeNull();

    setGymCompsFlag(false);
    await expect(claim(token, COMP_CLIMBERS.ana)).rejects.toMatchObject({ extensions: { code: 'FEATURE_DISABLED' } });
  });

  it('answers CONFLICT, never a database error, when one climber claims and joins at once', async () => {
    const world = await liveWorld(seed, { consenting: ['Fay', 'Gus'] });
    const tokens = [await claimToken(world.entrants.Fay), await claimToken(world.entrants.Gus)];
    const outcomes = await Promise.allSettled([
      claim(tokens[0], COMP_CLIMBERS.ana),
      claim(tokens[1], COMP_CLIMBERS.ana),
      joinAs(COMP_CLIMBERS.ana, world, 'Ana'),
    ]);
    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    for (const outcome of outcomes.filter((result) => result.status === 'rejected')) {
      expect((outcome as PromiseRejectedResult).reason).toMatchObject({ extensions: { code: 'CONFLICT' } });
    }
    const linked = await db
      .select()
      .from(dbSchema.compEntrants)
      .where(eq(dbSchema.compEntrants.userId, COMP_CLIMBERS.ana));
    expect(linked).toHaveLength(1);
  });

  it('tells staff which entries have an account, and nobody else', async () => {
    const world = await liveWorld(seed, { consenting: ['Fay', 'Gus'] });
    await claim(await claimToken(world.entrants.Fay), COMP_CLIMBERS.ana);
    const ben = await joinAs(COMP_CLIMBERS.ben, world, 'Ben');

    const setup = await compQueries.compSetup(null, { compUuid: world.compUuid }, judge());
    const staffRows = categoryOf(setup!, world.categoryUuid).entrants;
    const hasAccount = Object.fromEntries(staffRows.map((row) => [row.uuid, row.hasAccount]));
    expect(hasAccount).toMatchObject({
      [world.entrants.Fay]: true,
      [world.entrants.Gus]: false,
      [ben.entrantUuid]: true,
    });

    const publicComp = await compQueries.comp(null, { compUuid: world.compUuid }, authCtx(COMP_USERS.stranger));
    const publicRows = publicComp!.categories.flatMap((category) => category.entrants);
    expect(publicRows.length).toBeGreaterThan(0);
    for (const row of publicRows) {
      expect(Object.keys(row)).not.toContain('hasAccount');
    }
  });

  it('refuses an expired, tampered or foreign code', async () => {
    const world = await liveWorld(seed, { consenting: ['Fay'] });
    const issuedAt = new Date('2026-12-21T10:00:00Z');
    const signed = signCompEntryClaim(world.entrants.Fay, issuedAt)!;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(issuedAt.getTime() + 16 * 60 * 1000));
    await expect(claim(signed.token, COMP_CLIMBERS.ana)).rejects.toMatchObject({
      extensions: { code: 'BAD_USER_INPUT' },
    });
    vi.useRealTimers();

    const fresh = await claimToken(world.entrants.Fay);
    const [payload, signature] = fresh.split('.');
    const forged = Buffer.from(
      JSON.stringify({
        ...JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')),
        entrantUuid: world.rungs[0],
      }),
    ).toString('base64url');
    for (const token of [`${forged}.${signature}`, `${payload}.${signature.slice(0, -2)}xx`, 'not-a-token']) {
      await expect(claim(token, COMP_CLIMBERS.ana)).rejects.toMatchObject({ extensions: { code: 'BAD_USER_INPUT' } });
    }
    expect((await entrantRow(world.entrants.Fay)).userId).toBeNull();
  });
});

describe('myCompEntries', () => {
  it('answers the caller’s own entries and nobody else’s', async () => {
    const world = await liveWorld(seed, { consenting: ['Fay'] });
    await joinAs(COMP_CLIMBERS.ana, world, 'Ana');
    const read = (ctx: ReturnType<typeof authCtx>) =>
      compQueries.myCompEntries(null, { compUuid: world.compUuid }, ctx);

    expect((await read(authCtx(COMP_CLIMBERS.ana))).map((entry) => entry.screenName)).toEqual(['Ana']);
    expect(await read(authCtx(COMP_CLIMBERS.ben))).toEqual([]);
    expect(await read(anonCtx())).toEqual([]);
    expect(await compQueries.myCompEntries(null, { compUuid: 'not-a-uuid' }, authCtx(COMP_CLIMBERS.ana))).toEqual([]);
  });
});
