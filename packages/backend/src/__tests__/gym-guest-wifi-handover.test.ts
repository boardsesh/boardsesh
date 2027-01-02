import type Redis from 'ioredis';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { SYSTEM_BOARD_OWNER_ID } from '../graphql/resolvers/board-presence/shared';
import { applyGymClaim } from '../graphql/resolvers/social/gym-claims';
import { socialGymOwnerReassignMutations } from '../graphql/resolvers/social/gym-owner-reassign';
import { WIFI_GYMS_PER_HOUR } from '../utils/guest-wifi-reveal-budget';
import { resetAllRateLimits } from '../utils/rate-limiter';
import {
  addGymOnMap,
  addStaff,
  canShare,
  connectRedis,
  metresAway,
  PASSWORD,
  PIN,
  reveal,
  save,
  setUp,
  SSID,
  stored,
  tearDown,
  useRedis,
} from './helpers/gym-guest-wifi-world';
import { addAdmin, addPerson, addSystemOwner, as, code } from './helpers/gym-notice-world';

// A claim approved itself, and the gym moved on to somebody else within its 14 days. Whoever claimed it is
// kept as an admin of the gym, and is as unknown to us as before.

const { gymClaimOwnershipDecisions, gymClaims, gymMembers } = schema;

let redis: Redis;
let claimant: string;
let editor: string;
let next: string;
let admin: string;
let gym: Awaited<ReturnType<typeof addGymOnMap>>;

beforeAll(async () => {
  redis = await connectRedis();
});
afterAll(() => redis.quit());

beforeEach(async () => {
  resetAllRateLimits();
  setUp();
  useRedis(redis);
  await addSystemOwner();
  claimant = await addPerson('claimant');
  next = await addPerson('next');
  admin = await addAdmin();
  gym = await addGymOnMap(SYSTEM_BOARD_OWNER_ID, { isClaimed: false });
  // Without a reviewer it approved itself.
  expect(await applyGymClaim(await claimBy(claimant))).toMatchObject({ outcome: 'applied' });
  editor = await addStaff(gym.id, await addPerson('editor'));
});
afterEach(tearDown);

async function claimBy(claimantUserId: string) {
  const [pending] = await db
    .insert(gymClaims)
    .values({ gymId: gym.id, claimantUserId, method: 'admin', status: 'pending' })
    .returning();
  return pending;
}

async function reassignGym() {
  await socialGymOwnerReassignMutations.reassignGymOwner(
    null,
    { input: { gymUuid: gym.uuid, newOwnerId: next, expectedCurrentOwnerId: claimant, reason: 'The gym asked us' } },
    as(admin),
  );
}

async function approveQueuedClaim() {
  expect(await applyGymClaim(await claimBy(next), { reviewerId: admin })).toMatchObject({ outcome: 'applied' });
}

async function decideEverything(daysAgo: number) {
  await db
    .update(gymClaimOwnershipDecisions)
    .set({ decidedAt: new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000) })
    .where(eq(gymClaimOwnershipDecisions.gymUuid, gym.uuid));
}

describe.each([
  ['our team hands the gym over', reassignGym],
  ['we approve the claim of somebody else', approveQueuedClaim],
])('after %s', (_how, moveOn) => {
  beforeEach(moveOn);

  it('leaves whoever claimed it before as an admin', async () => {
    const members = await db.select().from(gymMembers).where(eq(gymMembers.gymId, gym.id));
    expect(members.find(({ userId }) => userId === claimant)?.role).toBe('admin');
  });

  it('lets the new owner save at once, and nobody the claimant may have let in', async () => {
    const later = await addStaff(gym.id, await addPerson('later'));
    for (const staff of [claimant, editor, later]) {
      const failure = await save(gym.uuid, staff).catch((error: unknown) => error);
      expect(failure).toEqual(code('GYM_CLAIM_PROBATION'));
      expect((failure as { extensions: { endsAt: string } }).extensions.endsAt).toMatch(/^\d{4}-\d\d-\d\dT/);
      expect(await canShare(gym.uuid, staff)).toBe(false);
    }
    expect(await stored(gym.id)).toBeNull();
    expect(await canShare(gym.uuid, next)).toBe(true);
    await expect(save(gym.uuid, next)).resolves.toMatchObject({ ssid: SSID });
  });

  it("gives them the new owner's password only at the gym, out of their allowance", async () => {
    await save(gym.uuid, next);
    for (const staff of [claimant, editor]) {
      expect(await reveal(gym.uuid, staff)).toBeNull();
      expect(await reveal(gym.uuid, staff, metresAway(900))).toBeNull();
      expect(await reveal(gym.uuid, staff, { position: PIN })).toMatchObject({ password: PASSWORD });
      expect(await asksLeft(staff)).toBe(WIFI_GYMS_PER_HOUR - 1);
    }
    expect(await reveal(gym.uuid, next)).toMatchObject({ password: PASSWORD });
  });

  it('trusts them like any other staff after 14 days', async () => {
    await save(gym.uuid, next);
    await decideEverything(13);
    expect(await canShare(gym.uuid, claimant)).toBe(false);
    await decideEverything(15);
    for (const staff of [claimant, editor]) {
      expect(await canShare(gym.uuid, staff)).toBe(true);
      expect(await reveal(gym.uuid, staff)).toMatchObject({ password: PASSWORD });
      await expect(save(gym.uuid, staff)).resolves.toMatchObject({ ssid: SSID });
    }
  });
});

/** At how many more gyms they can ask this hour. */
async function asksLeft(climber: string) {
  let left = 0;
  for (let asked = 0; asked < WIFI_GYMS_PER_HOUR; asked += 1) {
    const other = await addGymOnMap(SYSTEM_BOARD_OWNER_ID, { isClaimed: false });
    resetAllRateLimits();
    left += await reveal(other.uuid, climber, { position: PIN }).then(
      () => 1,
      () => 0,
    );
  }
  return left;
}

describe('staff nobody has to wait for', () => {
  it('are those of a gym whose claim we approved, after a handover too', async () => {
    const reviewed = await addGymOnMap(SYSTEM_BOARD_OWNER_ID, { isClaimed: false });
    const [pending] = await db
      .insert(gymClaims)
      .values({ gymId: reviewed.id, claimantUserId: claimant, method: 'admin', status: 'pending' })
      .returning();
    await applyGymClaim(pending, { reviewerId: admin });
    await socialGymOwnerReassignMutations.reassignGymOwner(
      null,
      { input: { gymUuid: reviewed.uuid, newOwnerId: next, expectedCurrentOwnerId: claimant, reason: 'It was sold' } },
      as(admin),
    );
    // The same account waits at the gym above.
    await expect(save(reviewed.uuid, claimant)).resolves.toMatchObject({ ssid: SSID });
    await expect(save(gym.uuid, claimant)).rejects.toEqual(code('GYM_CLAIM_PROBATION'));
  });
});
