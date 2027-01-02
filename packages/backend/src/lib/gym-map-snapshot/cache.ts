import { createCachedJsonFile, type EncodedJsonFile } from '../cached-json-file';
import { resolveAnonymousBoardVisibility } from './anonymous-board-flags';
import { encodeGymMapSnapshot } from './encode';
import { loadGymMapRows } from './query';

/** How long one process serves a built snapshot before reading the database again. */
export const GYM_MAP_SNAPSHOT_TTL_MS = 5 * 60 * 1000;
/** A snapshot built on fallen-back flags is rebuilt sooner, so it recovers within a minute. */
export const GYM_MAP_SNAPSHOT_FALLBACK_TTL_MS = 60 * 1000;

/** `shareable`: every board launch flag was decided, so shared caches may keep it. */
export type EncodedGymMapSnapshot = EncodedJsonFile;

const gymMapSnapshot = createCachedJsonFile({
  name: 'gym-map-snapshot',
  logLabel: 'GymMapSnapshot',
  build: async () => {
    const [rows, visibility] = await Promise.all([loadGymMapRows(), resolveAnonymousBoardVisibility()]);
    const content = encodeGymMapSnapshot({ ...rows, visibilityFlags: visibility.flags, generatedAt: '' });
    return {
      content,
      shareable: visibility.shareable,
      ttlMs: visibility.shareable ? GYM_MAP_SNAPSHOT_TTL_MS : GYM_MAP_SNAPSHOT_FALLBACK_TTL_MS,
      logged: { gyms: content.gyms.length },
    };
  },
});

/** The snapshot this process serves. */
export const getGymMapSnapshot = (): Promise<EncodedGymMapSnapshot> => gymMapSnapshot.get();

/** Tests only: forget the built snapshot. */
export const resetGymMapSnapshotCacheForTests = (): void => gymMapSnapshot.resetForTests();
