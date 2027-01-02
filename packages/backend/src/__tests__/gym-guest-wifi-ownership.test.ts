import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';

vi.mock('../email/email-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../email/email-service')>()),
  sendGymClaimRevokedEmail: vi.fn(() => Promise.resolve()),
}));

import { db } from '../db/client';
import { SYSTEM_BOARD_OWNER_ID } from '../graphql/resolvers/board-presence/shared';
import { socialGymClaimRevertMutations } from '../graphql/resolvers/social/gym-claim-revert';
import { applyGymClaim } from '../graphql/resolvers/social/gym-claims';
import { socialGymDuplicateMutations } from '../graphql/resolvers/social/gym-duplicates';
import { socialGymOwnerReassignMutations } from '../graphql/resolvers/social/gym-owner-reassign';
import { socialGymMutations } from '../graphql/resolvers/social/gyms';
import { resetAllRateLimits } from '../utils/rate-limiter';
import {
  addGymOnMap,
  canShare,
  read,
  reveal,
  save,
  setUp,
  SSID,
  stored,
  tearDown,
} from './helpers/gym-guest-wifi-world';
import { addAdmin, addPerson, addSystemOwner, as, code } from './helpers/gym-notice-world';

const { gymClaimOwnershipDecisions, gymClaims, gymGuestWifi, gyms, users } = schema;

let owner: string;
let climber: string;
let admin: string;
let gym: Awaited<ReturnType<typeof addGymOnMap>>;

beforeEach(async () => {
  resetAllRateLimits();
  setUp();
  await addSystemOwner();
  owner = await addPerson('owner');
  climber = await addPerson('climber');
  admin = await addAdmin();
  gym = await addGymOnMap(owner);
  await save(gym.uuid, owner);
});
afterEach(tearDown);

async function claimBy(gymId: number, claimantUserId: string) {
  const [pending] = await db
    .insert(gymClaims)
    .values({ gymId, claimantUserId, method: 'admin', status: 'pending' })
    .returning();
  return pending;
}

/** Nothing of the old network is left, and the gym's new owner starts from nothing. */
async function expectGone(gymId: number, gymUuid: string, nextOwner?: string) {
  expect(await stored(gymId)).toBeNull();
  if (nextOwner) {
    expect(await read(gymUuid, nextOwner)).toBeNull();
    expect(await reveal(gymUuid, nextOwner)).toBeNull();
  }
}

describe("a gym's guest Wi-Fi is deleted", () => {
  it('when a claim gives the gym to somebody else', async () => {
    const claimant = await addPerson('claimant');
    expect(await applyGymClaim(await claimBy(gym.id, claimant), { reviewerId: admin })).toMatchObject({
      outcome: 'applied',
    });
    await expectGone(gym.id, gym.uuid, claimant);
  });

  it('when a claim is reverted', async () => {
    const [claim] = await db.select().from(gymClaims).where(eq(gymClaims.gymId, gym.id));
    await db.insert(gymClaimOwnershipDecisions).values({
      claimId: claim.id,
      gymUuid: gym.uuid,
      didTransfer: true,
      decidedAt: new Date(),
      previousOwnerId: SYSTEM_BOARD_OWNER_ID,
    });
    await socialGymClaimRevertMutations.revertGymClaim(null, { input: { claimId: String(claim.id) } }, as(admin));
    await expectGone(gym.id, gym.uuid);
  });

  it('when our team hands the gym over', async () => {
    const next = await addPerson('next');
    await socialGymOwnerReassignMutations.reassignGymOwner(
      null,
      { input: { gymUuid: gym.uuid, newOwnerId: next, expectedCurrentOwnerId: owner, reason: 'The gym was sold' } },
      as(admin),
    );
    await expectGone(gym.id, gym.uuid, next);
    // A handover makes the new owner staff without a claim.
    await expect(save(gym.uuid, next)).resolves.toMatchObject({ ssid: SSID });
  });

  it('with the gym', async () => {
    await socialGymMutations.deleteGym(null, { gymUuid: gym.uuid }, as(admin));
    const [row] = await db.select().from(gyms).where(eq(gyms.id, gym.id));
    expect(row.deletedAt).not.toBeNull();
    await expectGone(gym.id, gym.uuid, owner);
  });

  it('when its gym is merged away, and the gym that stays keeps only its own', async () => {
    const survivor = await addGymOnMap(owner);
    const second = await addGymOnMap(owner);
    await save(second.uuid, owner, { ssid: 'Second' });
    const merge = (canonicalGymUuid: string, duplicateGymUuid: string) =>
      socialGymDuplicateMutations.mergeGyms(
        null,
        { input: { canonicalGymUuid, duplicateGymUuids: [duplicateGymUuid] } },
        as(admin),
      );
    await merge(survivor.uuid, gym.uuid);
    await expectGone(gym.id, gym.uuid, owner);
    expect(await stored(survivor.id)).toBeNull();

    await save(survivor.uuid, owner, { ssid: 'Survivor' });
    await merge(survivor.uuid, second.uuid);
    expect(await stored(second.id)).toBeNull();
    // A merged gym's old uuid answers with the gym that is left.
    expect(await read(second.uuid, climber)).toMatchObject({ gymUuid: survivor.uuid, ssid: 'Survivor' });
  });

  it('with the account that owns the gym, and not with an editor that saved it', async () => {
    const editor = await addPerson('editor');
    await db.insert(schema.gymMembers).values({ gymId: gym.id, userId: editor, role: 'editor' });
    await save(gym.uuid, editor);
    await db.delete(users).where(eq(users.id, editor));
    expect(await stored(gym.id)).toMatchObject({ ssid: SSID, savedBy: null });
    expect(await read(gym.uuid, climber)).toMatchObject({ ssid: SSID });

    await db.delete(users).where(eq(users.id, owner));
    expect(await db.select().from(gymGuestWifi).where(eq(gymGuestWifi.gymId, gym.id))).toEqual([]);
  });
});

describe('a gym in the 14 days after its claim', () => {
  it('shares no Wi-Fi, and says from when', async () => {
    const fresh = await addGymOnMap(SYSTEM_BOARD_OWNER_ID, { isClaimed: false });
    // Without a reviewer it approved itself.
    await applyGymClaim(await claimBy(fresh.id, owner));
    const failure = await save(fresh.uuid, owner).catch((error: unknown) => error);
    expect(failure).toEqual(code('GYM_CLAIM_PROBATION'));
    expect((failure as { extensions: { endsAt: string } }).extensions.endsAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    // Its own words, not those about deleting a gym.
    expect((failure as Error).message).toMatch(/Wi-Fi/);
    expect((failure as Error).message).not.toMatch(/delete/);
    expect(await canShare(fresh.uuid, owner)).toBe(false);
    expect(await stored(fresh.id)).toBeNull();

    await db
      .update(gymClaimOwnershipDecisions)
      .set({ decidedAt: new Date(Date.now() - 15 * 24 * 60 * 60 * 1000) })
      .where(eq(gymClaimOwnershipDecisions.gymUuid, fresh.uuid));
    expect(await canShare(fresh.uuid, owner)).toBe(true);
    await expect(save(fresh.uuid, owner)).resolves.toMatchObject({ ssid: SSID });
  });
});
