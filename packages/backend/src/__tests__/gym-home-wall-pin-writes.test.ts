import { describe, it, expect, beforeEach } from 'vite-plus/test';
import { v4 as uuidv4 } from 'uuid';
import { eq, sql } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { socialBoardMutations } from '../graphql/resolvers/social/boards';
import { resetAllRateLimits } from '../utils/rate-limiter';

/**
 * Writes around a home wall's pin (gym-home-wall-pin.ts). The app stamps the
 * pin it showed for a gym onto a new board, and search shows even the lister
 * their home wall at 2 dp. The lister's board at their own home wall gets the
 * gym's exact point back; nobody else's board ever does. The existing-wall
 * check inside createBoard's transaction finds a home wall by its 2 dp pin.
 */

const SYSTEM_OWNER = '00000000-0000-0000-0000-000000000000';
const LISTER = 'home-pin-write-lister';
const STRANGER = 'home-pin-write-stranger';

// 47.0044, 8.0044 shows as 47.00, 8.00, about 590 m away.
const HOME = { latitude: 47.0044, longitude: 8.0044 };
const HOME_PIN = { latitude: 47, longitude: 8 };
// 40 m from the home wall's exact point, about 630 m from its pin.
const NEXT_DOOR = { latitude: 47.0047, longitude: 8.0046 };
const MASTERS_2019 = { boardType: 'moonboard', layoutId: 5, sizeId: 1, setIds: '17,18,19,20' };

let connectionCounter = 0;
const authCtx = (userId: string): ConnectionContext =>
  ({
    connectionId: `home-pin-write-${userId}-${connectionCounter++}`,
    isAuthenticated: true,
    userId,
  }) as ConnectionContext;

async function insertGym(ownerId: string, name: string, address: string | null, pin: typeof HOME) {
  const uuid = uuidv4();
  const [gym] = await db
    .insert(dbSchema.gyms)
    .values({ uuid, slug: uuid, ownerId, name, address, ...pin, isPublic: true, isListed: true })
    .returning({ id: dbSchema.gyms.id });
  return { id: gym.id, uuid };
}

async function insertWall(ownerId: string, gymId: number, pin: typeof HOME) {
  const uuid = uuidv4();
  await db
    .insert(dbSchema.userBoards)
    .values({ uuid, slug: uuid, ownerId, ...MASTERS_2019, name: 'Garage MoonBoard', gymId, ...pin, isPublic: true });
  return uuid;
}

const createBoard = (userId: string, input: Record<string, unknown>) =>
  socialBoardMutations.createBoard(
    null,
    { input: { ...MASTERS_2019, name: 'My MoonBoard', ...input } },
    authCtx(userId),
  ) as Promise<{ uuid: string; gymUuid: string | null }>;

const storedPoint = async (boardUuid: string) => {
  const [board] = await db.select().from(dbSchema.userBoards).where(eq(dbSchema.userBoards.uuid, boardUuid));
  return { latitude: board.latitude, longitude: board.longitude, gymId: board.gymId };
};

let home: { id: number; uuid: string };

beforeEach(async () => {
  resetAllRateLimits();
  await db.execute(sql`
    TRUNCATE TABLE "community_roles", "gym_members", "gym_claims", "gym_owner_reassignments", "user_boards", "gyms"
    RESTART IDENTITY CASCADE
  `);
  for (const id of [SYSTEM_OWNER, LISTER, STRANGER]) {
    await db.execute(sql`
      INSERT INTO "users" (id, email, name, created_at, updated_at)
      VALUES (${id}, ${id + '@test.com'}, ${'User ' + id}, now(), now())
      ON CONFLICT (id) DO NOTHING
    `);
  }
  home = await insertGym(LISTER, 'Lister Garage Wall', null, HOME);
});

describe('createBoard at a home wall', () => {
  it("gives the lister's board the gym's exact point when it carries the 2 dp pin", async () => {
    const created = await createBoard(LISTER, { gymUuid: home.uuid, ...HOME_PIN });

    expect(await storedPoint(created.uuid)).toEqual({ ...HOME, gymId: home.id });
  });

  it("keeps a stranger's board at the 2 dp pin they were shown", async () => {
    const created = await createBoard(STRANGER, { gymUuid: home.uuid, ...HOME_PIN });

    expect(await storedPoint(created.uuid)).toEqual({ ...HOME_PIN, gymId: home.id });
  });

  it("keeps the lister's own point when it is anything but the 2 dp pin", async () => {
    const created = await createBoard(LISTER, { gymUuid: home.uuid, latitude: 47.01, longitude: 8.0 });

    expect(await storedPoint(created.uuid)).toEqual({ latitude: 47.01, longitude: 8.0, gymId: home.id });
  });
});

describe('updateBoard at a home wall', () => {
  const updateBoard = (userId: string, boardUuid: string) =>
    socialBoardMutations.updateBoard(null, { input: { boardUuid, ...HOME_PIN } }, authCtx(userId));

  it("gives the lister's board the gym's exact point, and leaves a stranger's at the 2 dp pin", async () => {
    const listersBoard = await insertWall(LISTER, home.id, NEXT_DOOR);
    const strangersBoard = await insertWall(STRANGER, home.id, NEXT_DOOR);

    await updateBoard(LISTER, listersBoard);
    await updateBoard(STRANGER, strangersBoard);

    expect(await storedPoint(listersBoard)).toEqual({ ...HOME, gymId: home.id });
    expect(await storedPoint(strangersBoard)).toEqual({ ...HOME_PIN, gymId: home.id });
  });
});

describe("createBoard's existing-wall recheck inside its transaction", () => {
  it('finds a wall at a home wall with no address by its 2 dp pin', async () => {
    // The stranger's own gym, next door: auto-attach runs only the in-transaction recheck.
    const shed = await insertGym(STRANGER, 'Stranger Shed Wall', '14 Upper Street', NEXT_DOOR);
    const listersWall = await insertWall(LISTER, home.id, HOME);

    const refusal = await createBoard(STRANGER, {
      locationName: 'Stranger Shed Wall',
      ...NEXT_DOOR,
      existingWallCheck: 'REJECT_IF_FOUND',
    }).then(
      () => null,
      (error: { extensions?: { code?: string; candidates?: Array<{ boardUuid: string }> } }) => error.extensions,
    );

    expect(refusal?.code).toBe('BOARD_EXISTING_WALLS');
    expect(refusal?.candidates?.map((candidate) => candidate.boardUuid)).toEqual([listersWall]);
    const [{ total }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(dbSchema.userBoards)
      .where(eq(dbSchema.userBoards.gymId, shed.id));
    expect(total).toBe(0);
  });
});

describe('the auto-gym physical match', () => {
  it("skips a stranger's home wall and attaches to the synced gym of the same name", async () => {
    await insertGym(LISTER, 'Rockhaus Zentrum', null, HOME);
    const synced = await insertGym(SYSTEM_OWNER, 'Rockhaus Zentrum', '9 Main Street', NEXT_DOOR);

    const created = await createBoard(STRANGER, { locationName: 'Rockhaus Zentrum', ...HOME });

    expect((await storedPoint(created.uuid)).gymId).toBe(synced.id);
  });
});
