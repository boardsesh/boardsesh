import { describe, it, expect, beforeEach } from 'vite-plus/test';
import { v4 as uuidv4 } from 'uuid';
import { sql } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { socialGymQueries } from '../graphql/resolvers/social/gyms';
import { resetAllRateLimits } from '../utils/rate-limiter';

/**
 * `myGyms` with `includeFollowed` (the app's Your gyms): a follow outlives a gym
 * going private, and only its owner and members may see a private gym. So the
 * follow arm lists public gyms only, while the owner and member arms list a
 * private gym as before.
 */

const FOLLOWER = 'followed-vis-follower';
const GYM_OWNER = 'followed-vis-owner';
const MEMBER = 'followed-vis-member';

let connectionCounter = 0;
const authCtx = (userId: string): ConnectionContext =>
  ({
    connectionId: `followed-vis-${userId}-${connectionCounter++}`,
    isAuthenticated: true,
    userId,
  }) as ConnectionContext;

async function insertGym(ownerId: string, name: string, isPublic: boolean) {
  const uuid = uuidv4();
  const [gym] = await db
    .insert(dbSchema.gyms)
    .values({ uuid, slug: `followed-vis-${uuid}`, ownerId, name, isPublic, isListed: isPublic })
    .returning({ id: dbSchema.gyms.id });
  return { id: gym.id, uuid };
}

const followedUuids = async (userId: string) => {
  const result = await socialGymQueries.myGyms(null, { input: { includeFollowed: true } }, authCtx(userId));
  return { uuids: result.gyms.map((gym) => gym.uuid), totalCount: result.totalCount };
};

beforeEach(async () => {
  resetAllRateLimits();
  await db.execute(sql`
    TRUNCATE TABLE "community_roles", "gym_members", "gym_follows", "gym_claims", "user_boards", "gyms"
    RESTART IDENTITY CASCADE
  `);
  for (const id of [FOLLOWER, GYM_OWNER, MEMBER]) {
    await db.execute(sql`
      INSERT INTO "users" (id, email, name, created_at, updated_at)
      VALUES (${id}, ${id + '@test.com'}, ${'User ' + id}, now(), now())
      ON CONFLICT (id) DO NOTHING
    `);
  }
});

describe('myGyms includeFollowed', () => {
  it('lists a followed public gym', async () => {
    const gym = await insertGym(GYM_OWNER, 'Open Wall', true);
    await db.insert(dbSchema.gymFollows).values({ gymId: gym.id, userId: FOLLOWER });

    expect(await followedUuids(FOLLOWER)).toEqual({ uuids: [gym.uuid], totalCount: 1 });
  });

  it('leaves out a followed gym that went private', async () => {
    const gym = await insertGym(GYM_OWNER, 'Closed Wall', true);
    await db.insert(dbSchema.gymFollows).values({ gymId: gym.id, userId: FOLLOWER });
    await db.execute(sql`UPDATE gyms SET is_public = false WHERE id = ${gym.id}`);

    expect(await followedUuids(FOLLOWER)).toEqual({ uuids: [], totalCount: 0 });
  });

  it('still lists a private gym its owner follows', async () => {
    const gym = await insertGym(GYM_OWNER, 'Owner Private Wall', false);
    await db.insert(dbSchema.gymFollows).values({ gymId: gym.id, userId: GYM_OWNER });

    expect(await followedUuids(GYM_OWNER)).toEqual({ uuids: [gym.uuid], totalCount: 1 });
  });

  it('still lists a private gym to a member who follows it', async () => {
    const gym = await insertGym(GYM_OWNER, 'Members Private Wall', false);
    await db.insert(dbSchema.gymMembers).values({ gymId: gym.id, userId: MEMBER, role: 'member' });
    await db.insert(dbSchema.gymFollows).values({ gymId: gym.id, userId: MEMBER });

    expect(await followedUuids(MEMBER)).toEqual({ uuids: [gym.uuid], totalCount: 1 });
  });
});
