import { createHash } from 'node:crypto';
import {
  beaconLookupKey,
  GYM_BEACON_FILE_VERSION,
  isCommonIdentity,
  type GymBeaconFileEntry,
  type GymBeaconFileV1,
} from '@boardsesh/gym-beacons';
import type { GymBeaconFileRows } from './query';

const sha256Hex = (text: string): string => createHash('sha256').update(text).digest('hex');

/** 5 decimals, about a metre, like the gym map. Anything that is no coordinate becomes null. */
function coordinate(degrees: number | null, limit: number): number | null {
  if (degrees === null || !Number.isFinite(degrees) || Math.abs(degrees) > limit) {
    return null;
  }
  // `|| 0` folds -0 into 0.
  return Math.round(degrees * 1e5) / 1e5 || 0;
}

/** Version 1 of the public file, from the rows `loadGymBeaconFileRows` read. Pure. */
export function encodeGymBeaconFile({ beacons, gyms, boards }: GymBeaconFileRows): GymBeaconFileV1 {
  const boardsByGym = new Map<number, string[]>(gyms.map((gym) => [gym.id, []]));
  for (const board of boards) {
    boardsByGym.get(board.gymId)?.push(board.uuid);
  }
  const indexByGym = new Map(gyms.map((gym, gymIndex) => [gym.id, gymIndex]));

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
        boards: boardsByGym.get(gym.id) ?? [],
      };
    }),
    beacons: beacons.flatMap((beacon): GymBeaconFileEntry[] => {
      const gymIndex = indexByGym.get(beacon.gymId);
      // A gym can go between the two reads.
      return gymIndex === undefined
        ? []
        : [
            [
              beaconLookupKey(beacon, sha256Hex),
              gymIndex,
              beacon.boardUuid,
              beacon.isShared || isCommonIdentity(beacon) ? 1 : 0,
            ],
          ];
    }),
  };
}
