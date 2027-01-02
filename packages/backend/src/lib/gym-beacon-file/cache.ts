import { createCachedJsonFile, type EncodedJsonFile } from '../cached-json-file';
import { encodeGymBeaconFile } from './encode';
import { loadGymBeaconFileRows } from './query';

/** How long one process serves a built file before reading the database again. */
export const GYM_BEACON_FILE_TTL_MS = 5 * 60 * 1000;

const gymBeaconFile = createCachedJsonFile({
  name: 'gym-beacon-file',
  logLabel: 'GymBeaconFile',
  build: async () => {
    const content = encodeGymBeaconFile(await loadGymBeaconFileRows());
    return {
      content,
      shareable: true,
      ttlMs: GYM_BEACON_FILE_TTL_MS,
      logged: { gyms: content.gyms.length, beacons: content.beacons.length },
    };
  },
});

/** The gym beacon file this process serves. */
export const getGymBeaconFile = (): Promise<EncodedJsonFile> => gymBeaconFile.get();

/** Tests only: forget the built file. */
export const resetGymBeaconFileCacheForTests = (): void => gymBeaconFile.resetForTests();
