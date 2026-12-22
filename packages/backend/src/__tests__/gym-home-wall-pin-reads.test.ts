import { describe, it, expect, beforeEach } from 'vite-plus/test';
import { createRequire } from 'node:module';
import type * as GraphQLModule from 'graphql';
import { v4 as uuidv4 } from 'uuid';
import { eq, sql } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { schema as executableSchema } from '../graphql/index';
import { socialGymMutations, socialGymQueries } from '../graphql/resolvers/social/gyms';
import { socialBoardQueries } from '../graphql/resolvers/social/boards';
import { socialGymMatchQueries } from '../graphql/resolvers/social/gym-matching';
import { socialBoardWallCandidateQueries } from '../graphql/resolvers/social/board-wall-candidates';
import { resetAllRateLimits } from '../utils/rate-limiter';

/**
 * A home wall's pin on every read that carries it (gym-home-wall-pin.ts). A
 * person listed it, nobody runs it as a gym and its address holds no number,
 * so its pin may be someone's house: anyone who can't edit it gets 2 dp, and
 * every distance is measured from that 2 dp point. Its editors get the exact
 * pin on a detail read, which the gym form loads and saves back, and its lister
 * gets it on a directory page too. A gym its staff run, or one with a house
 * number in its address, stays exact.
 */

const { execute, parse } = createRequire(import.meta.url)('graphql') as typeof GraphQLModule;

const SYSTEM_OWNER = '00000000-0000-0000-0000-000000000000';
const LISTER = 'home-pin-lister';
const GYM_EDITOR = 'home-pin-editor';
const STRANGER = 'home-pin-stranger';
const STAFF = 'home-pin-staff';

// 47.0044, 8.0044 shows as 47.00, 8.00, about 590 m away.
const HOME = { latitude: 47.0044, longitude: 8.0044 };
const HOME_PIN = { latitude: 47, longitude: 8 };
const ADDRESSED = { latitude: 47.1044, longitude: 8.1044 };
const RUN_BY_GYM = { latitude: 47.2044, longitude: 8.2044 };

let connectionCounter = 0;
const authCtx = (userId: string): ConnectionContext =>
  ({ connectionId: `home-pin-${userId}-${connectionCounter++}`, isAuthenticated: true, userId }) as ConnectionContext;
const anonCtx = (): ConnectionContext =>
  ({ connectionId: `home-pin-anon-${connectionCounter++}`, isAuthenticated: false }) as ConnectionContext;

type Pin = { latitude: number | null; longitude: number | null };
const pinOf = (gym: Pin | null | undefined) => ({ latitude: gym?.latitude, longitude: gym?.longitude });

type Seeded = { home: { id: number; uuid: string; slug: string }; addressedUuid: string; runByGymUuid: string };
let seeded: Seeded;

async function insertGym(ownerId: string, name: string, address: string | null, pin: typeof HOME) {
  const uuid = uuidv4();
  const slug = `home-pin-${uuid}`;
  const [gym] = await db
    .insert(dbSchema.gyms)
    .values({ uuid, slug, ownerId, name, address, ...pin, isPublic: true, isListed: true })
    .returning({ id: dbSchema.gyms.id });
  return { id: gym.id, uuid, slug };
}

beforeEach(async () => {
  resetAllRateLimits();
  await db.execute(sql`
    TRUNCATE TABLE "community_roles", "gym_members", "gym_claims", "gym_owner_reassignments", "user_boards", "gyms"
    RESTART IDENTITY CASCADE
  `);
  for (const id of [SYSTEM_OWNER, LISTER, GYM_EDITOR, STRANGER, STAFF]) {
    await db.execute(sql`
      INSERT INTO "users" (id, email, name, created_at, updated_at)
      VALUES (${id}, ${id + '@test.com'}, ${'User ' + id}, now(), now())
      ON CONFLICT (id) DO NOTHING
    `);
  }
  const home = await insertGym(LISTER, 'Garage Wall', 'Islington, London', HOME);
  const addressed = await insertGym(LISTER, 'Shed Wall', '12 Upper Street', ADDRESSED);
  const runByGym = await insertGym(STAFF, 'Run By Staff Wall', null, RUN_BY_GYM);
  await db.insert(dbSchema.gymMembers).values({ gymId: home.id, userId: GYM_EDITOR, role: 'editor' });
  await db
    .insert(dbSchema.gymClaims)
    .values({ gymId: runByGym.id, claimantUserId: STAFF, method: 'admin', status: 'approved' });
  seeded = { home, addressedUuid: addressed.uuid, runByGymUuid: runByGym.uuid };
});

const gymByUuid = (gymUuid: string, ctx: ConnectionContext) =>
  socialGymQueries.gym(null, { gymUuid }, ctx) as Promise<Pin | null>;

describe('gym detail reads', () => {
  it('give anonymous visitors and other climbers the 2 dp pin', async () => {
    expect(pinOf(await gymByUuid(seeded.home.uuid, anonCtx()))).toEqual(HOME_PIN);
    expect(pinOf(await gymByUuid(seeded.home.uuid, authCtx(STRANGER)))).toEqual(HOME_PIN);
    const bySlug = (await socialGymQueries.gymBySlug(null, { slug: seeded.home.slug }, anonCtx())) as Pin;
    expect(pinOf(bySlug)).toEqual(HOME_PIN);
  });

  it('give the lister and the gym editor the exact pin the gym form saves back', async () => {
    expect(pinOf(await gymByUuid(seeded.home.uuid, authCtx(LISTER)))).toEqual(HOME);
    expect(pinOf(await gymByUuid(seeded.home.uuid, authCtx(GYM_EDITOR)))).toEqual(HOME);
    const mine = (await socialGymQueries.myGyms(null, {}, authCtx(LISTER))) as { gyms: Array<Pin & { uuid: string }> };
    expect(pinOf(mine.gyms.find((gym) => gym.uuid === seeded.home.uuid))).toEqual(HOME);
  });

  it("answer an editor's save with the exact pin, which the gym form re-seeds from", async () => {
    for (const editor of [LISTER, GYM_EDITOR]) {
      const updated = (await socialGymMutations.updateGym(
        null,
        { input: { gymUuid: seeded.home.uuid, description: `Saved by ${editor}` } },
        authCtx(editor),
      )) as Pin;
      expect(pinOf(updated)).toEqual(HOME);
    }
    const [stored] = await db.select().from(dbSchema.gyms).where(eq(dbSchema.gyms.id, seeded.home.id));
    expect(pinOf(stored)).toEqual(HOME);
  });

  it('keep an addressed gym and a staff-run gym exact for everyone', async () => {
    expect(pinOf(await gymByUuid(seeded.addressedUuid, anonCtx()))).toEqual(ADDRESSED);
    expect(pinOf(await gymByUuid(seeded.runByGymUuid, anonCtx()))).toEqual(RUN_BY_GYM);
    expect(pinOf(await gymByUuid(seeded.runByGymUuid, authCtx(STRANGER)))).toEqual(RUN_BY_GYM);
  });
});

describe('searchGyms directory pages', () => {
  const SEARCH = `
    query Search($input: SearchGymsInput!) {
      searchGyms(input: $input) { gyms { uuid latitude longitude } }
    }
  `;

  /** Through the shipped schema, so the anonymous directory projection runs too. */
  async function searchPins(ctx: ConnectionContext) {
    const result = await execute({
      schema: executableSchema,
      document: parse(SEARCH),
      variableValues: { input: { limit: 20, offset: 0 } },
      contextValue: ctx,
    });
    expect(result.errors ?? []).toEqual([]);
    const { gyms } = (result.data as { searchGyms: { gyms: Array<Pin & { uuid: string }> } }).searchGyms;
    return new Map(gyms.map((gym) => [gym.uuid, pinOf(gym)]));
  }

  it('round a home wall for everyone but its lister, and leave the others exact', async () => {
    // A gym editor who did not list it reads the directory like anyone else.
    for (const ctx of [anonCtx(), authCtx(STRANGER), authCtx(GYM_EDITOR)]) {
      const pins = await searchPins(ctx);
      expect(pins.get(seeded.home.uuid)).toEqual(HOME_PIN);
      expect(pins.get(seeded.addressedUuid)).toEqual(ADDRESSED);
      expect(pins.get(seeded.runByGymUuid)).toEqual(RUN_BY_GYM);
    }
  });

  it('give the lister their own listing exact on the same query', async () => {
    const pins = await searchPins(authCtx(LISTER));
    expect(pins.get(seeded.home.uuid)).toEqual(HOME);
    expect(pins.get(seeded.addressedUuid)).toEqual(ADDRESSED);
  });
});

describe('a board at a home wall', () => {
  it("shows a viewer who can't see the board's own place the gym's 2 dp pin", async () => {
    const boardUuid = uuidv4();
    await db.insert(dbSchema.userBoards).values({
      uuid: boardUuid,
      slug: boardUuid,
      ownerId: LISTER,
      boardType: 'moonboard',
      layoutId: 5,
      sizeId: 1,
      setIds: '17,18,19,20',
      name: 'Garage MoonBoard',
      gymId: seeded.home.id,
      ...HOME,
      hideLocation: true,
      isPublic: true,
    });

    const board = (await socialBoardQueries.board(null, { boardUuid }, anonCtx())) as Pin;
    expect(pinOf(board)).toEqual(HOME_PIN);
  });
});

describe('findSimilarGyms', () => {
  const near = (userId: string) =>
    socialGymMatchQueries.findSimilarGyms(null, { input: { name: 'Garage Wall', ...HOME } }, authCtx(userId));

  it("matches a stranger's home wall of any name within 150 m plus the rounding", async () => {
    // 590 m from its 2 dp pin: createGym's duplicate check must still name it.
    const other = await socialGymMatchQueries.findSimilarGyms(
      null,
      { input: { name: 'Something Else', ...HOME } },
      authCtx(STRANGER),
    );
    expect(other.map((gym) => gym.uuid)).toContain(seeded.home.uuid);
  });

  it("measures a stranger's distance to the 2 dp pin, and the lister's to the exact one", async () => {
    const fromStranger = (await near(STRANGER)).find((gym) => gym.uuid === seeded.home.uuid);
    const fromLister = (await near(LISTER)).find((gym) => gym.uuid === seeded.home.uuid);

    expect(fromStranger?.distanceMeters).toBeGreaterThan(550);
    expect(fromStranger?.distanceMeters).toBeLessThan(620);
    expect(fromLister?.distanceMeters).toBe(0);
  });
});

describe('existingWallCandidates', () => {
  type Candidates = {
    candidates: Array<{ board: { uuid: string }; source: string; gymDistanceMeters: number | null }>;
  };
  const wallsNear = (gymUuid: string, ctx: ConnectionContext) =>
    socialBoardWallCandidateQueries.existingWallCandidates(
      null,
      { input: { gymUuid, boardType: 'moonboard', layoutId: 5, sizeId: 1, setIds: '17,18,19,20' } },
      ctx,
    ) as Promise<Candidates>;

  async function wallAt(gymUuid: string) {
    const [gym] = await db
      .select()
      .from(dbSchema.gyms)
      .where(sql`${dbSchema.gyms.uuid} = ${gymUuid}`);
    const uuid = uuidv4();
    await db.insert(dbSchema.userBoards).values({
      uuid,
      slug: uuid,
      ownerId: STAFF,
      boardType: 'moonboard',
      layoutId: 5,
      sizeId: 1,
      setIds: '17,18,19,20',
      name: 'Gym MoonBoard',
      gymId: gym.id,
      latitude: gym.latitude,
      longitude: gym.longitude,
      isPublic: true,
    });
    return uuid;
  }

  it('measures a nearby home wall from its 2 dp pin', async () => {
    // A gym 40 m from the home wall's exact point and 630 m from its pin.
    const nextDoor = await insertGym(STAFF, 'Next Door', '14 Upper Street', { latitude: 47.0047, longitude: 8.0046 });
    const homeWall = await wallAt(seeded.home.uuid);

    const { candidates } = await wallsNear(nextDoor.uuid, authCtx(STRANGER));
    const nearby = candidates.find((candidate) => candidate.board.uuid === homeWall);

    expect(nearby?.source).toBe('NEARBY_LISTING');
    expect(nearby?.gymDistanceMeters).toBeGreaterThan(600);
    expect(nearby?.gymDistanceMeters).toBeLessThan(660);
  });

  it("centres a stranger's search on the home wall's 2 dp pin and still finds the gym next door", async () => {
    const nextDoor = await insertGym(STAFF, 'Next Door', '14 Upper Street', { latitude: 47.0047, longitude: 8.0046 });
    const nextDoorWall = await wallAt(nextDoor.uuid);

    const fromStranger = await wallsNear(seeded.home.uuid, anonCtx());
    const fromLister = await wallsNear(seeded.home.uuid, authCtx(LISTER));
    const distanceIn = (result: Candidates) =>
      result.candidates.find((candidate) => candidate.board.uuid === nextDoorWall)?.gymDistanceMeters;

    expect(distanceIn(fromStranger)).toBeGreaterThan(600);
    expect(distanceIn(fromStranger)).toBeLessThan(660);
    expect(distanceIn(fromLister)).toBeLessThan(50);
  });
});
