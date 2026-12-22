import { GYM_SNAPSHOT_VERSION } from '@boardsesh/gym-finder';

// Shared by the snapshot tests: an in-memory store and a small file.

/** MMKV's surface the snapshot store uses, in memory. */
export function memoryStorage() {
  const values = new Map<string, string | number>();
  return {
    getString: (key: string) => {
      const value = values.get(key);
      return typeof value === 'string' ? value : undefined;
    },
    getNumber: (key: string) => {
      const value = values.get(key);
      return typeof value === 'number' ? value : undefined;
    },
    set: (key: string, value: string | number | boolean | ArrayBuffer) => {
      if (typeof value === 'string' || typeof value === 'number') {
        values.set(key, value);
      }
    },
    remove: (key: string) => values.delete(key),
  };
}

/** A one-gym snapshot file in the current format. */
export const SNAPSHOT_FILE = JSON.stringify({
  v: GYM_SNAPSHOT_VERSION,
  generatedAt: '2026-12-22T10:00:00Z',
  boardTypes: ['kilter'],
  gyms: [
    {
      slug: 'eustonwall',
      name: 'EustonWall',
      lat: 51.527,
      lng: -0.139,
      cc: 'GB',
      locality: 'London',
      flags: 1,
      boards: [[0, 1, 10, 'k', 0, 0]],
    },
  ],
});
