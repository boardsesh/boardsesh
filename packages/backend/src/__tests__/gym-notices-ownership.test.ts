import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';

vi.mock('../email/email-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../email/email-service')>()),
  sendGymClaimRevokedEmail: vi.fn(() => Promise.resolve()),
}));

import { db } from '../db/client';
import { SYSTEM_BOARD_OWNER_ID } from '../graphql/resolvers/board-presence/shared';
import { gymClaimProbationEndsAt } from '../graphql/resolvers/social/gym-claim-guardrails';
import { socialGymClaimRevertMutations } from '../graphql/resolvers/social/gym-claim-revert';
import { applyGymClaim } from '../graphql/resolvers/social/gym-claims';
import { socialGymOwnerReassignMutations } from '../graphql/resolvers/social/gym-owner-reassign';
import { resetGymNoticesFlagForTests } from '../services/gym-notices-flag';
import { resetAllRateLimits } from '../utils/rate-limiter';
import {
  addAdmin,
  addGym,
  addPerson,
  addSystemOwner,
  as,
  canPost,
  code,
  DAY,
  NEW_SET,
  post,
  queue,
  read,
  remove,
  report,
  rows,
  turn,
} from './helpers/gym-notice-world';

const { gymNoticeReports, gymNotices, gyms, users } = schema;

let owner: string;
let climber: string;
let gym: typeof gyms.$inferSelect;

beforeEach(async () => {
  resetAllRateLimits();
  turn('on');
  await db.delete(gymNoticeReports);
  owner = await addPerson('owner');
  climber = await addPerson('climber');
  gym = await addGym(owner);
});

afterEach(() => {
  vi.unstubAllEnvs();
  resetGymNoticesFlagForTests();
});

async function claim(gymId: number, claimantUserId: string) {
  const [pending] = await db
    .insert(schema.gymClaims)
    .values({ gymId, claimantUserId, method: 'admin', status: 'pending' })
    .returning();
  return pending;
}

describe('a gym notice and who owns the gym', () => {
  it('needs a gym run by its staff, not one that a climber listed', async () => {
    const listed = await addGym(climber, { isClaimed: false });
    await expect(post(listed.uuid, climber)).rejects.toEqual(code('GYM_HAS_NO_STAFF'));
    expect(await canPost(listed.uuid, climber)).toBe(false);
    // One that is there all the same says nothing, and doesn't come back for the next owner.
    await db.insert(gymNotices).values({
      gymId: listed.id,
      authorUserId: climber,
      postedByStaff: false,
      body: 'From before',
      expiresAt: new Date(Date.now() + DAY),
    });
    expect(await read(listed.uuid, climber)).toBeNull();

    expect(await applyGymClaim(await claim(listed.id, owner))).toMatchObject({ outcome: 'applied' });
    expect(await read(listed.uuid, climber)).toBeNull();
    expect(await rows(listed.id)).toMatchObject([{ removedBy: owner, removalReason: 'admin' }]);
    expect(await canPost(listed.uuid, owner)).toBe(true);
    await expect(post(listed.uuid, owner)).resolves.toMatchObject({ postedByStaff: true });
  });

  it('comes down when a claim or our team moves the gym', async () => {
    const admin = await addAdmin();
    await post(gym.uuid, owner);
    const claimant = await addPerson('claimant');
    await applyGymClaim(await claim(gym.id, claimant), { reviewerId: admin });
    expect(await read(gym.uuid, climber)).toBeNull();
    expect(await rows(gym.id)).toMatchObject([{ removedBy: admin, removalReason: 'admin' }]);

    const byClaimant = await post(gym.uuid, claimant);
    expect(await read(gym.uuid, climber)).toEqual({ ...byClaimant, viewerCanRemove: false });
    const next = await addPerson('next');
    await socialGymOwnerReassignMutations.reassignGymOwner(
      null,
      {
        input: { gymUuid: gym.uuid, newOwnerId: next, expectedCurrentOwnerId: claimant, reason: 'The gym was sold' },
      },
      as(admin),
    );
    expect(await read(gym.uuid, climber)).toBeNull();
    // A handover makes the new owner staff without a claim.
    await expect(post(gym.uuid, next)).resolves.toMatchObject({ body: NEW_SET });
  });

  it('comes down when the claim is reverted', async () => {
    await addSystemOwner();
    const admin = await addAdmin();
    const [claim] = await db.select().from(schema.gymClaims).where(eq(schema.gymClaims.gymId, gym.id));
    await db.insert(schema.gymClaimOwnershipDecisions).values({
      claimId: claim.id,
      gymUuid: gym.uuid,
      didTransfer: true,
      decidedAt: new Date(),
      previousOwnerId: SYSTEM_BOARD_OWNER_ID,
    });
    await post(gym.uuid, owner);
    await socialGymClaimRevertMutations.revertGymClaim(null, { input: { claimId: String(claim.id) } }, as(admin));
    expect(await rows(gym.id)).toMatchObject([{ removedBy: admin, removalReason: 'admin' }]);
    await db.update(gyms).set({ ownerId: climber }).where(eq(gyms.id, gym.id));
    expect(await read(gym.uuid, climber)).toBeNull();
  });

  it('can be posted during probation', async () => {
    await addSystemOwner();
    const fresh = await addGym(SYSTEM_BOARD_OWNER_ID, { isClaimed: false });
    await applyGymClaim(await claim(fresh.id, owner));
    expect(await gymClaimProbationEndsAt(fresh.id)).not.toBeNull();
    const posted = await post(fresh.uuid, owner);
    expect(await read(fresh.uuid, climber)).toEqual({ ...posted, viewerCanRemove: false });
    expect(await remove(fresh.uuid, owner)).toBe(true);
  });

  it('goes with the gym when its owner deletes their account, and so do the reports', async () => {
    const admin = await addAdmin();
    const posted = await post(gym.uuid, owner);
    await report(posted.uuid, climber);
    expect(await queue(admin)).toMatchObject({ totalCount: 1 });
    await db.delete(users).where(eq(users.id, owner));
    expect(await rows(gym.id)).toEqual([]);
    expect(await queue(admin)).toMatchObject({ totalCount: 0 });
    expect(await read(gym.uuid, climber)).toBeNull();
  });

  it('answers to the uuid of a gym that was merged into this one', async () => {
    const merged = randomUUID();
    await db.insert(gyms).values({
      uuid: merged,
      slug: merged,
      name: 'Merged gym',
      ownerId: owner,
      isPublic: true,
      deletedAt: new Date(),
      mergedIntoGymId: gym.id,
    });
    const posted = await post(merged, owner);
    expect(posted.gymUuid).toBe(gym.uuid);
    expect(await read(merged, climber)).toEqual({ ...posted, viewerCanRemove: false });
    expect(await canPost(merged, owner)).toBe(true);
    expect(await remove(merged, owner)).toBe(true);
  });
});
