import { randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { db } from '../../db/client';
import {
  gymBeaconFieldResolvers,
  gymBeaconMutations,
  gymBeaconQueries,
} from '../../graphql/resolvers/social/gym-beacons';
import { resetGymBeaconsFlagForTests } from '../../services/gym-beacons-flag';
import { as } from './gym-notice-world';

export const SAMSUNG_TV = '[TV] Samsung 7 Series (55)';

/** As `createBoardseshBeaconUid` makes them: our namespace and a random instance. */
export const ourBeaconUid = () => `3d93240b5ca7df37409d${randomUUID().replaceAll('-', '').slice(0, 12)}`;
/** A device name that ends in a serial number, so it counts as unique. */
export const plugName = () => `ShellyPlug-1${randomUUID().replaceAll('-', '').slice(0, 11)}`;

type BoardOverrides = Partial<typeof schema.userBoards.$inferInsert>;

export async function addBoard(gymId: number | null, ownerId: string, overrides: BoardOverrides = {}) {
  const uuid = randomUUID();
  const [board] = await db
    .insert(schema.userBoards)
    .values({
      uuid,
      slug: uuid,
      name: 'Main wall',
      ownerId,
      gymId,
      boardType: 'moonboard',
      layoutId: 5,
      sizeId: 1,
      setIds: '17,18,19,20,21,22,23',
      isPublic: true,
      ...overrides,
    })
    .returning();
  return board;
}

export const beacons = (gymUuid: string, viewer: string | null) =>
  gymBeaconQueries.gymBeacons(null, { gymUuid }, as(viewer));
export const canManage = (gymUuid: string, viewer: string | null) =>
  gymBeaconFieldResolvers.viewerCanManageGymBeacons({ uuid: gymUuid }, null, as(viewer));
export const add = (
  gymUuid: string,
  viewer: string | null,
  device: { kind?: string; identity?: string; boardUuid?: string | null; deviceName?: string | null } = {},
) =>
  gymBeaconMutations.addGymBeacon(
    null,
    { input: { gymUuid, kind: 'EDDYSTONE', identity: ourBeaconUid(), ...device } },
    as(viewer),
  );
export const move = (uuid: string, viewer: string | null, boardUuid: string | null) =>
  gymBeaconMutations.moveGymBeacon(null, { uuid, boardUuid }, as(viewer));
export const remove = (uuid: string, viewer: string | null) =>
  gymBeaconMutations.removeGymBeacon(null, { uuid }, as(viewer));

export const beaconRows = (gymId: number) =>
  db
    .select()
    .from(schema.gymBeacons)
    .where(eq(schema.gymBeacons.gymId, gymId))
    .orderBy(asc(schema.gymBeacons.createdAt));

export function turnBeacons(flag: 'on' | 'off') {
  vi.stubEnv('FEATURE_FLAG_OVERRIDES', flag === 'on' ? 'gym-beacons' : 'gym-beacons=false');
  resetGymBeaconsFlagForTests();
}
