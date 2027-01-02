import { createHash } from 'node:crypto';
import {
  beaconLookupKey,
  GYM_BEACON_FILE_VERSION,
  isCommonIdentity,
  type GymBeaconFileEntry,
  type GymBeaconFileV1,
} from '@boardsesh/gym-beacons';
import type { GymBeaconFileBoardRow, GymBeaconFileRows } from './query';

const sha256Hex = (text: string): string => createHash('sha256').update(text).digest('hex');

/** 5 decimals, about a metre, like the gym map. Anything that is no coordinate becomes null. */
function coordinate(degrees: number | null, limit: number): number | null {
  if (degrees === null || !Number.isFinite(degrees) || Math.abs(degrees) > limit) {
    return null;
  }
  // `|| 0` folds -0 into 0.
  return Math.round(degrees * 1e5) / 1e5 || 0;
}

/** The gyms whose one and only board is listed and their own. */
function soloBoards(boards: readonly GymBeaconFileBoardRow[]): Map<number, string | null> {
  const soloByGym = new Map<number, string | null>();
  for (const { gymId, uuid, isListed, isGymsOwn } of boards) {
    soloByGym.set(gymId, soloByGym.has(gymId) || !isListed || !isGymsOwn ? null : uuid);
  }
  return soloByGym;
}

/** Version 1 of the public file, from the rows `loadGymBeaconFileRows` read. Pure. */
export function encodeGymBeaconFile({ beacons, gyms, boards }: GymBeaconFileRows): GymBeaconFileV1 {
  const soloByGym = soloBoards(boards);
  const indexByGym = new Map(gyms.map((gym, gymIndex) => [gym.id, gymIndex]));
  const named = beacons.map((beacon) => ({ beacon, key: beaconLookupKey(beacon, sha256Hex) }));
  // A gym has each device once, so a key that comes back belongs to another gym.
  const gymsByKey = new Map<string, number>();
  for (const { key } of named) {
    gymsByKey.set(key, (gymsByKey.get(key) ?? 0) + 1);
  }

  return {
    v: GYM_BEACON_FILE_VERSION,
    generatedAt: '',
    gyms: gyms.map((gym) => {
      const lat = coordinate(gym.latitude, 90);
      const lng = coordinate(gym.longitude, 180);
      const hasPin = lat !== null && lng !== null;
      return {
        uuid: gym.uuid,
        name: gym.name,
        lat: hasPin ? lat : null,
        lng: hasPin ? lng : null,
        soloBoard: soloByGym.get(gym.id) ?? null,
      };
    }),
    beacons: named.flatMap(({ beacon, key }): GymBeaconFileEntry[] => {
      const gymIndex = indexByGym.get(beacon.gymId);
      const needsSecondSign = isCommonIdentity(beacon) || (gymsByKey.get(key) ?? 0) > 1;
      // A gym can go between the two reads.
      return gymIndex === undefined ? [] : [[key, gymIndex, beacon.boardUuid, needsSecondSign ? 1 : 0]];
    }),
  };
}
