import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { SYSTEM_BOARD_OWNER_ID } from '../graphql/resolvers/board-presence/shared';
import { gymClaimProbationEndsAt } from '../graphql/resolvers/social/gym-claim-guardrails';
import { applyGymClaim } from '../graphql/resolvers/social/gym-claims';
import { gymBeaconFieldResolvers } from '../graphql/resolvers/social/gym-beacons';
import { GYM_BEACONS_MAX } from '../graphql/resolvers/social/gym-beacons/write';
import { resetGymBeaconsFlagForTests } from '../services/gym-beacons-flag';
import { resetAllRateLimits } from '../utils/rate-limiter';
import {
  add,
  addBoard,
  beaconRows,
  beacons,
  canManage,
  move,
  ourBeaconUid,
  plugName,
  remove,
  SAMSUNG_TV,
  turnBeacons,
} from './helpers/gym-beacon-world';
import { addGym, addPerson, addSystemOwner, as, code } from './helpers/gym-notice-world';

const { gymBeacons, gymClaims, gymMembers, userBoards } = schema;

let owner: string;
let climber: string;
let gym: Awaited<ReturnType<typeof addGym>>;
let wall: Awaited<ReturnType<typeof addBoard>>;

beforeEach(async () => {
  resetAllRateLimits();
  turnBeacons('on');
  owner = await addPerson('owner');
  climber = await addPerson('climber');
  gym = await addGym(owner);
  wall = await addBoard(gym.id, owner);
});

afterEach(() => {
  vi.unstubAllEnvs();
  resetGymBeaconsFlagForTests();
});

describe('registering a device', () => {
  it('keeps a beacon at a board and a TV at reception, in the spelling phones use', async () => {
    const identity = ourBeaconUid();
    const spaced = `${identity.slice(0, 20).toUpperCase()} ${identity.slice(20).toUpperCase()}`;
    const byWall = await add(gym.uuid, owner, { identity: spaced, boardUuid: wall.uuid, deviceName: 'BCU1_12' });
    expect(byWall).toMatchObject({
      kind: 'EDDYSTONE',
      identity,
      deviceName: 'BCU1_12',
      place: 'BOARD',
      board: { uuid: wall.uuid, name: 'Main wall' },
      needsSecondSign: false,
    });
    const television = await add(gym.uuid, owner, { kind: 'NAME', identity: `${SAMSUNG_TV} ` });
    expect(television).toMatchObject({
      kind: 'NAME',
      identity: SAMSUNG_TV,
      place: 'RECEPTION',
      board: null,
      needsSecondSign: true,
    });
    expect(await beacons(gym.uuid, owner)).toEqual([byWall, television]);
    expect(await beaconRows(gym.id)).toMatchObject([{ addedByUserId: owner }, { addedByUserId: owner }]);
  });

  it('wants a second sign once another gym has the same device, and not before', async () => {
    const identity = plugName();
    await add(gym.uuid, owner, { kind: 'NAME', identity });
    expect(await beacons(gym.uuid, owner)).toMatchObject([{ needsSecondSign: false }]);
    const elsewhere = await addGym(climber);
    expect(await add(elsewhere.uuid, climber, { kind: 'NAME', identity })).toMatchObject({ needsSecondSign: true });
    expect(await beacons(gym.uuid, owner)).toMatchObject([{ needsSecondSign: true }]);
    // From a gym climbers can't find, nobody can make another gym's device common.
    await db.update(schema.gyms).set({ isPublic: false }).where(eq(schema.gyms.id, elsewhere.id));
    expect(await beacons(gym.uuid, owner)).toMatchObject([{ needsSecondSign: false }]);
  });

  it('refuses a device the gym has, an identity no phone can match, and one too many', async () => {
    const identity = ourBeaconUid();
    await add(gym.uuid, owner, { identity });
    await expect(add(gym.uuid, owner, { identity: identity.toUpperCase(), boardUuid: wall.uuid })).rejects.toEqual(
      code('GYM_BEACON_EXISTS'),
    );
    await expect(add(gym.uuid, owner, { identity: 'not a beacon id' })).rejects.toEqual(code('BAD_USER_INPUT'));
    await expect(add(gym.uuid, owner, { kind: 'NAME', identity: 'TV' })).rejects.toEqual(code('BAD_USER_INPUT'));

    await db.insert(gymBeacons).values(
      Array.from({ length: GYM_BEACONS_MAX - 1 }, () => ({
        gymId: gym.id,
        kind: 'eddystone' as const,
        identity: ourBeaconUid(),
      })),
    );
    await expect(add(gym.uuid, owner)).rejects.toEqual(code('GYM_BEACON_LIMIT'));
    expect(await beaconRows(gym.id)).toHaveLength(GYM_BEACONS_MAX);
  });

  it('takes only a board climbers can see at this gym', async () => {
    const elsewhere = await addGym(climber);
    const hidden = [
      await addBoard(gym.id, owner, { isPublic: false }),
      await addBoard(gym.id, owner, { isUnlisted: true }),
      await addBoard(gym.id, owner, { deletedAt: new Date() }),
      await addBoard(elsewhere.id, climber),
      await addBoard(null, owner),
      await addBoard(gym.id, owner),
    ];
    await db
      .insert(schema.resourcePrivacy)
      .values({ kind: 'board', resourceId: hidden[5].uuid, ownerId: owner, audience: 'only_me' });
    for (const board of hidden) {
      await expect(add(gym.uuid, owner, { boardUuid: board.uuid })).rejects.toEqual(code('BAD_USER_INPUT'));
    }
    expect(await beaconRows(gym.id)).toEqual([]);
  });
});

describe('moving and removing a device', () => {
  it('moves between a board and reception', async () => {
    const { uuid } = await add(gym.uuid, owner);
    expect(await move(uuid, owner, wall.uuid)).toMatchObject({ uuid, place: 'BOARD', board: { uuid: wall.uuid } });
    expect(await move(uuid, owner, null)).toMatchObject({ uuid, place: 'RECEPTION', board: null });
    const hidden = await addBoard(gym.id, owner, { isPublic: false });
    await expect(move(uuid, owner, hidden.uuid)).rejects.toEqual(code('BAD_USER_INPUT'));
  });

  it('shows staff a device whose board left the gym, with no board', async () => {
    const { uuid } = await add(gym.uuid, owner, { boardUuid: wall.uuid });
    await db.update(userBoards).set({ gymId: null }).where(eq(userBoards.id, wall.id));
    expect(await beacons(gym.uuid, owner)).toMatchObject([{ uuid, place: 'BOARD', board: null }]);
  });

  it('tells a stranger the same about a device that exists and one that is gone', async () => {
    const { uuid } = await add(gym.uuid, owner);
    await expect(move(uuid, climber, null)).rejects.toEqual(code('NOT_FOUND'));
    expect(await remove(uuid, climber)).toBe(false);
    expect(await remove(uuid, owner)).toBe(true);
    expect(await remove(uuid, owner)).toBe(false);
    await expect(move(uuid, owner, null)).rejects.toEqual(code('NOT_FOUND'));
  });
});

describe('who can manage devices', () => {
  it('is whoever can edit the gym, and nobody else sees them', async () => {
    const editor = await addPerson('editor');
    const member = await addPerson('member');
    await db.insert(gymMembers).values([
      { gymId: gym.id, userId: editor, role: 'editor' },
      { gymId: gym.id, userId: member, role: 'member' },
    ]);
    const { uuid } = await add(gym.uuid, editor);
    expect(await beacons(gym.uuid, owner)).toMatchObject([{ uuid }]);
    expect(await canManage(gym.uuid, editor)).toBe(true);
    for (const outsider of [member, climber, null]) {
      expect(await canManage(gym.uuid, outsider)).toBe(false);
      expect(await beacons(gym.uuid, outsider)).toEqual([]);
      await expect(add(gym.uuid, outsider)).rejects.toThrow();
    }
    expect(await beaconRows(gym.id)).toHaveLength(1);
  });

  it('needs a gym its own staff run', async () => {
    const listed = await addGym(climber, { isClaimed: false });
    expect(await canManage(listed.uuid, climber)).toBe(false);
    await expect(add(listed.uuid, climber)).rejects.toEqual(code('GYM_HAS_NO_STAFF'));
  });

  it('is settled by the listing state where the gym brings one, and only to refuse', async () => {
    const field = gymBeaconFieldResolvers.viewerCanManageGymBeacons;
    expect(await field({ uuid: gym.uuid, listingState: 'UNCLAIMED' }, null, as(owner))).toBe(false);
    expect(await field({ uuid: gym.uuid, listingState: 'RUN_BY_GYM' }, null, as(owner))).toBe(true);
    expect(await field({ uuid: gym.uuid, listingState: 'RUN_BY_GYM' }, null, as(climber))).toBe(false);
  });

  it('waits for the end of probation to add or move, and never to remove', async () => {
    await addSystemOwner();
    const fresh = await addGym(SYSTEM_BOARD_OWNER_ID, { isClaimed: false });
    const [claim] = await db
      .insert(gymClaims)
      .values({ gymId: fresh.id, claimantUserId: owner, method: 'admin', status: 'pending' })
      .returning();
    await applyGymClaim(claim);
    const endsAt = await gymClaimProbationEndsAt(fresh.id);
    expect(endsAt).not.toBeNull();
    await expect(add(fresh.uuid, owner)).rejects.toMatchObject({
      extensions: { code: 'GYM_CLAIM_PROBATION', endsAt: endsAt?.toISOString() },
    });
    const [kept] = await db
      .insert(gymBeacons)
      .values({ gymId: fresh.id, kind: 'eddystone', identity: ourBeaconUid() })
      .returning();
    await expect(move(kept.id, owner, null)).rejects.toEqual(code('GYM_CLAIM_PROBATION'));
    expect(await remove(kept.id, owner)).toBe(true);
  });

  it('is nobody while the flag is off, except to take a device away', async () => {
    const { uuid } = await add(gym.uuid, owner);
    turnBeacons('off');
    expect(await canManage(gym.uuid, owner)).toBe(false);
    expect(await beacons(gym.uuid, owner)).toEqual([]);
    await expect(add(gym.uuid, owner)).rejects.toEqual(code('GYM_BEACONS_CLOSED'));
    await expect(move(uuid, owner, wall.uuid)).rejects.toEqual(code('GYM_BEACONS_CLOSED'));
    expect(await remove(uuid, owner)).toBe(true);
  });
});
