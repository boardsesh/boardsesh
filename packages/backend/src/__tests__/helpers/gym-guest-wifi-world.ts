import { randomUUID } from 'node:crypto';
import Redis from 'ioredis';
import { eq } from 'drizzle-orm';
import { vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { RevealGymGuestWifiPasswordInput, SaveGymGuestWifiInput } from '@boardsesh/shared-schema/generated';
import { db } from '../../db/client';
import {
  gymGuestWifiFieldResolvers,
  gymGuestWifiMutations,
  gymGuestWifiQueries,
} from '../../graphql/resolvers/social/gym-guest-wifi';
import { redisClientManager } from '../../redis/client';
import { resetGymGuestWifiFlagForTests } from '../../services/gym-guest-wifi-flag';
import { addGym, as } from './gym-notice-world';

const { gymGuestWifi, gyms, userBoards } = schema;

export const SSID = 'Blocfabrik Guest';
export const PASSWORD = 'ten a muerte 2027';
export const TEST_SECRET = 'gym-wifi-backend-test-only-secret';
/** Where every gym of this file is. */
export const PIN = { latitude: 47.2, longitude: 8.3 };

/** A gym its staff run, past probation, on the map. */
export async function addGymOnMap(ownerId: string, options: Parameters<typeof addGym>[1] = {}) {
  const { id } = await addGym(ownerId, options);
  const [gym] = await db.update(gyms).set(PIN).where(eq(gyms.id, id)).returning();
  return gym;
}

export async function addStaff(gymId: number, userId: string, role: 'admin' | 'editor' | 'member' = 'editor') {
  await db.insert(schema.gymMembers).values({ gymId, userId, role });
  return userId;
}

let boardCount = 0;
/** A board linked to the gym, with the serial its controller says over Bluetooth. */
export async function addBoard(
  ownerId: string,
  gymId: number | null,
  options: { boardType?: string; serial?: string; isPublic?: boolean } = {},
) {
  const uuid = randomUUID();
  boardCount += 1;
  const [board] = await db
    .insert(userBoards)
    .values({
      uuid,
      slug: uuid,
      name: `Wall ${boardCount}`,
      ownerId,
      boardType: options.boardType ?? 'kilter',
      layoutId: 1,
      sizeId: 800 + boardCount,
      setIds: '1,2',
      angle: 40,
      gymId,
      isPublic: options.isPublic ?? true,
      serialNumber: options.serial ?? `WIFI${uuid.slice(0, 8).toUpperCase()}`,
    })
    .returning();
  return board;
}

type Board = Awaited<ReturnType<typeof addBoard>>;
export const heard = ({ boardType, serialNumber }: Pick<Board, 'boardType' | 'serialNumber'>) => ({
  heardBoards: [{ boardType, observedSerialNumber: serialNumber! }],
});
/** So many metres north of the pin. */
export const metresAway = (metres: number) => ({
  position: { latitude: PIN.latitude + metres / 111_195, longitude: PIN.longitude },
});

export const read = (gymUuid: string, viewer: string | null) =>
  gymGuestWifiQueries.gymGuestWifi(null, { gymUuid }, as(viewer));
export const save = (gymUuid: string, viewer: string | null, network: Partial<SaveGymGuestWifiInput> = {}) =>
  gymGuestWifiMutations.saveGymGuestWifi(
    null,
    { input: { gymUuid, ssid: SSID, passwordAccess: 'SHARED', password: PASSWORD, ...network } },
    as(viewer),
  );
export const remove = (gymUuid: string, viewer: string | null) =>
  gymGuestWifiMutations.removeGymGuestWifi(null, { gymUuid }, as(viewer));
export const reveal = (
  gymUuid: string,
  viewer: string | null,
  whereabouts: Omit<RevealGymGuestWifiPasswordInput, 'gymUuid'> = {},
) => gymGuestWifiMutations.revealGymGuestWifiPassword(null, { input: { gymUuid, ...whereabouts } }, as(viewer));
export const canShare = (gymUuid: string, viewer: string | null) =>
  gymGuestWifiFieldResolvers.viewerCanShareGuestWifi({ uuid: gymUuid }, null, as(viewer));

export const stored = async (gymId: number) =>
  (await db.select().from(gymGuestWifi).where(eq(gymGuestWifi.gymId, gymId))).at(0) ?? null;

export function turn(flag: 'on' | 'off') {
  vi.stubEnv('FEATURE_FLAG_OVERRIDES', flag === 'on' ? 'gym-guest-wifi' : 'gym-guest-wifi=false');
  resetGymGuestWifiFlagForTests();
}

/** The flag on and a key of its own, as in production. Undo it with `tearDown`. */
export function setUp() {
  turn('on');
  vi.stubEnv('GYM_WIFI_SECRET', TEST_SECRET);
}

export function tearDown() {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  resetGymGuestWifiFlagForTests();
}

export async function connectRedis(): Promise<Redis> {
  const publisher = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6380', { maxRetriesPerRequest: 1 });
  await publisher.ping();
  return publisher;
}

/** The allowance lives only in Redis, so without this nobody but staff reads a password. */
export function useRedis(publisher: Redis) {
  vi.spyOn(redisClientManager, 'isRedisConnected').mockReturnValue(true);
  vi.spyOn(redisClientManager, 'getClients').mockReturnValue({
    publisher,
    subscriber: publisher,
    streamConsumer: publisher,
  } as unknown as ReturnType<typeof redisClientManager.getClients>);
}
