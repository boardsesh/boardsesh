import { createHash, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { beaconLookupKey, GYM_BEACON_FILE_PATH, isGymBeaconFileV1, type GymBeaconFileV1 } from '@boardsesh/gym-beacons';
import * as schema from '@boardsesh/db/schema';

vi.mock('../utils/redis-rate-limiter', () => ({ checkRateLimitRedis: vi.fn(async () => {}) }));
vi.mock('../email/email-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../email/email-service')>()),
  sendGymClaimRevokedEmail: vi.fn(() => Promise.resolve()),
}));

import { db } from '../db/client';
import { SYSTEM_BOARD_OWNER_ID } from '../graphql/resolvers/board-presence/shared';
import { socialGymClaimRevertMutations } from '../graphql/resolvers/social/gym-claim-revert';
import { socialGymDuplicateMutations } from '../graphql/resolvers/social/gym-duplicates';
import { socialGymOwnerReassignMutations } from '../graphql/resolvers/social/gym-owner-reassign';
import type { handleGymBeaconFile } from '../handlers/gym-beacon-file';
import { PUBLIC_JSON_FILE_CACHE_CONTROL } from '../handlers/public-json-file';
import { publicDataRouteFor } from '../handlers/public-data-routes';
import { getGymBeaconFile, resetGymBeaconFileCacheForTests } from '../lib/gym-beacon-file/cache';
import { resetGymBeaconsFlagForTests } from '../services/gym-beacons-flag';
import { boardRepairStateHash } from '../services/board-repair-state';
import { mergeDuplicateBoards } from '../services/merge-duplicate-boards';
import { resetAllRateLimits } from '../utils/rate-limiter';
import { add, addBoard, beaconRows, ourBeaconUid, plugName, SAMSUNG_TV, turnBeacons } from './helpers/gym-beacon-world';
import { callPublicFile } from './helpers/call-public-file';
import { addAdmin, addGym, addPerson, addSystemOwner, as } from './helpers/gym-notice-world';

const { gymBeacons, gyms, userBoards } = schema;

let owner: string;
let gym: Awaited<ReturnType<typeof addGym>>;
let wall: Awaited<ReturnType<typeof addBoard>>;

beforeEach(async () => {
  resetAllRateLimits();
  turnBeacons('on');
  owner = await addPerson('owner');
  gym = await addGym(owner);
  await db.update(gyms).set({ latitude: 51.5074561, longitude: -0.1277583 }).where(eq(gyms.id, gym.id));
  wall = await addBoard(gym.id, owner);
});

afterEach(() => {
  vi.unstubAllEnvs();
  resetGymBeaconsFlagForTests();
});

const keyOf = (kind: 'eddystone' | 'name', identity: string) =>
  beaconLookupKey({ kind, identity }, (text) => createHash('sha256').update(text).digest('hex'));

async function readFile(): Promise<{ text: string; file: GymBeaconFileV1 }> {
  resetGymBeaconFileCacheForTests();
  const text = (await getGymBeaconFile()).json.toString();
  return { text, file: JSON.parse(text) as GymBeaconFileV1 };
}

/** What the file says about one gym: its entry, and its devices without the index. */
async function inFile(gymUuid: string) {
  const { file } = await readFile();
  const gymIndex = file.gyms.findIndex((entry) => entry.uuid === gymUuid);
  return {
    gym: file.gyms[gymIndex],
    beacons: file.beacons
      .filter((entry) => entry[1] === gymIndex)
      .map(([key, , boardUuid, needsSecondSign]) => [key, boardUuid, needsSecondSign]),
  };
}

describe('the gym beacon file', () => {
  it('names devices by hash, with the gym and its pin', async () => {
    const beacon = ourBeaconUid();
    await add(gym.uuid, owner, { identity: beacon, boardUuid: wall.uuid, deviceName: 'BCU1_12' });
    await add(gym.uuid, owner, { kind: 'NAME', identity: SAMSUNG_TV });

    expect(await inFile(gym.uuid)).toEqual({
      gym: { uuid: gym.uuid, name: gym.name, lat: 51.50746, lng: -0.12776, soloBoard: wall.uuid },
      beacons: [
        [keyOf('eddystone', beacon), wall.uuid, 0],
        [keyOf('name', SAMSUNG_TV), null, 1],
      ],
    });
    const { text } = await readFile();
    for (const secret of [beacon, 'Samsung', 'BCU1_12', owner]) {
      expect(text).not.toContain(secret);
    }
  });

  it('marks a device that two gyms registered, for both', async () => {
    const identity = plugName();
    const other = await addGym(await addPerson('other'));
    await add(gym.uuid, owner, { kind: 'NAME', identity });
    await add(other.uuid, other.ownerId, { kind: 'NAME', identity });
    const expected = [[keyOf('name', identity), null, 1]];
    expect((await inFile(gym.uuid)).beacons).toEqual(expected);
    expect((await inFile(other.uuid)).beacons).toEqual(expected);
  });

  it('skips a device whose board climbers no longer see there, and keeps the others', async () => {
    const reception = ourBeaconUid();
    await add(gym.uuid, owner, { boardUuid: wall.uuid });
    await add(gym.uuid, owner, { identity: reception });
    for (const change of [
      { isPublic: false },
      { isPublic: true, isUnlisted: true },
      { isUnlisted: false, gymId: null },
    ]) {
      await db.update(userBoards).set(change).where(eq(userBoards.id, wall.id));
      expect(await inFile(gym.uuid)).toMatchObject({
        gym: { soloBoard: null },
        beacons: [[keyOf('eddystone', reception), null, 0]],
      });
    }
  });

  it('leaves out a gym that is private, unlisted, gone or no longer run by its staff', async () => {
    await add(gym.uuid, owner);
    expect((await inFile(gym.uuid)).gym).toBeDefined();
    for (const change of [{ isPublic: false }, { isListed: false }, { deletedAt: new Date() }]) {
      await db.update(gyms).set(change).where(eq(gyms.id, gym.id));
      expect((await inFile(gym.uuid)).gym).toBeUndefined();
      await db.update(gyms).set({ isPublic: true, isListed: true, deletedAt: null }).where(eq(gyms.id, gym.id));
    }
    await db.update(schema.gymClaims).set({ status: 'revoked' }).where(eq(schema.gymClaims.gymId, gym.id));
    expect((await inFile(gym.uuid)).gym).toBeUndefined();
  });

  it('settles reception only for a gym with one board of its own', async () => {
    await add(gym.uuid, owner);
    const solo = async () => (await inFile(gym.uuid)).gym?.soloBoard;
    expect(await solo()).toBe(wall.uuid);
    // One that climbers can't see is still a second board.
    const second = await addBoard(gym.id, owner, { isPublic: false });
    expect(await solo()).toBeNull();
    await db.update(userBoards).set({ deletedAt: new Date() }).where(eq(userBoards.id, second.id));
    expect(await solo()).toBe(wall.uuid);

    // Any climber can list their own board at a gym. Nobody is sent to it.
    const climber = await addPerson('climber');
    await db.update(userBoards).set({ ownerId: climber }).where(eq(userBoards.id, wall.id));
    expect(await solo()).toBeNull();
    await db.insert(schema.gymMembers).values({ gymId: gym.id, userId: climber, role: 'member' });
    expect(await solo()).toBeNull();
    await db.update(schema.gymMembers).set({ role: 'editor' }).where(eq(schema.gymMembers.userId, climber));
    expect(await solo()).toBe(wall.uuid);
  });

  it('has no pin for a gym without one', async () => {
    await db.update(gyms).set({ latitude: null, longitude: null }).where(eq(gyms.id, gym.id));
    await add(gym.uuid, owner);
    expect((await inFile(gym.uuid)).gym).toMatchObject({ lat: null, lng: null });
  });

  it('is served on the v1 path, for everybody, and kept by shared caches', async () => {
    await add(gym.uuid, owner);
    resetGymBeaconFileCacheForTests();
    const route = publicDataRouteFor(GYM_BEACON_FILE_PATH)!;
    const handler: typeof handleGymBeaconFile = (req, res) =>
      route(req, res, new URL(GYM_BEACON_FILE_PATH, 'https://ws.test'));
    const answer = await callPublicFile(handler);
    expect(answer).toMatchObject({
      status: 200,
      headers: { 'Cache-Control': PUBLIC_JSON_FILE_CACHE_CONTROL, 'Access-Control-Allow-Origin': '*' },
    });
    const file: unknown = JSON.parse(answer.body.toString());
    expect(isGymBeaconFileV1(file) && file.gyms.map(({ uuid }) => uuid)).toContain(gym.uuid);
    expect((await callPublicFile(handler, { 'if-none-match': answer.headers.ETag })).status).toBe(304);
    expect(publicDataRouteFor('/gyms/map/beacons-v2.json')).toBeUndefined();
  });
});

describe('a gym or a board that goes away', () => {
  it("moves the duplicate gym's devices, and keeps one of a device both had", async () => {
    await addSystemOwner();
    const admin = await addAdmin();
    const duplicate = await addGym(owner);
    const [shared, moved] = [ourBeaconUid(), ourBeaconUid()];
    await add(duplicate.uuid, owner, { identity: shared });
    await add(duplicate.uuid, owner, { identity: moved });
    await add(gym.uuid, owner, { identity: shared, boardUuid: wall.uuid });
    await db.update(gyms).set({ latitude: 51.50746, longitude: -0.12776 }).where(eq(gyms.id, duplicate.id));

    await socialGymDuplicateMutations.mergeGyms(
      null,
      { input: { canonicalGymUuid: gym.uuid, duplicateGymUuids: [duplicate.uuid] } },
      as(admin),
    );
    expect(await beaconRows(duplicate.id)).toEqual([]);
    const left = await beaconRows(gym.id);
    // The gym that stays says where the shared one stands.
    expect(new Map(left.map((row) => [row.identity, row.boardId]))).toEqual(
      new Map([
        [shared, wall.id],
        [moved, null],
      ]),
    );
  });

  it("moves a merged board's devices to the board that is left", async () => {
    await addSystemOwner();
    const admin = await addAdmin();
    const duplicate = await addBoard(gym.id, owner);
    await add(gym.uuid, owner, { boardUuid: duplicate.uuid });
    await mergeDuplicateBoards(
      {
        gymUuid: gym.uuid,
        canonicalBoardUuid: wall.uuid,
        duplicateBoardUuids: [duplicate.uuid],
        reason: 'Operator confirmed these are the same physical wall.',
        expectedStates: [wall, duplicate].map((board) => ({
          boardUuid: board.uuid,
          stateHash: boardRepairStateHash(board, undefined),
        })),
      },
      as(admin),
    );
    expect(await beaconRows(gym.id)).toMatchObject([{ boardId: wall.id }]);
    expect((await inFile(gym.uuid)).beacons).toMatchObject([[expect.any(String), wall.uuid, 0]]);
  });

  it('keeps the devices for the next owner, and deletes them when the gym is left without staff', async () => {
    await addSystemOwner();
    const admin = await addAdmin();
    const next = await addPerson('next');
    await add(gym.uuid, owner);
    const handOver = (newOwnerId: string, expectedCurrentOwnerId: string) =>
      socialGymOwnerReassignMutations.reassignGymOwner(
        null,
        { input: { gymUuid: gym.uuid, newOwnerId, expectedCurrentOwnerId, reason: 'The gym was sold' } },
        as(admin),
      );
    await handOver(next, owner);
    expect(await beaconRows(gym.id)).toHaveLength(1);
    await handOver(SYSTEM_BOARD_OWNER_ID, next);
    expect(await beaconRows(gym.id)).toEqual([]);
  });

  it('deletes the devices when the claim is reverted', async () => {
    await addSystemOwner();
    const admin = await addAdmin();
    await add(gym.uuid, owner);
    const [claim] = await db.select().from(schema.gymClaims).where(eq(schema.gymClaims.gymId, gym.id));
    await db.insert(schema.gymClaimOwnershipDecisions).values({
      claimId: claim.id,
      gymUuid: gym.uuid,
      didTransfer: true,
      decidedAt: new Date(),
      previousOwnerId: SYSTEM_BOARD_OWNER_ID,
    });
    const untouched = await addGym(await addPerson('other'));
    await db.insert(gymBeacons).values({ gymId: untouched.id, kind: 'name', identity: randomUUID() });
    await socialGymClaimRevertMutations.revertGymClaim(null, { input: { claimId: String(claim.id) } }, as(admin));
    expect(await beaconRows(gym.id)).toEqual([]);
    expect(await beaconRows(untouched.id)).toHaveLength(1);
  });
});
