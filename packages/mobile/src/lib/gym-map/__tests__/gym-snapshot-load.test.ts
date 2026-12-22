import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GYM_SNAPSHOT_VERSION } from '@boardsesh/gym-finder';

vi.mock('react-native-mmkv', () => ({
  createMMKV: () => {
    throw new Error('no native storage in tests');
  },
}));
vi.mock('../../env', () => ({ BACKEND_URL: 'https://backend.test' }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: false }) }));
vi.mock('../../graphql/hooks', () => ({ useMyGyms: () => ({ data: undefined }) }));

import { GymSnapshotHttpError, GYM_SNAPSHOT_URL } from '../fetch-gym-snapshot';
import { readStoredGymSnapshot, setGymSnapshotStorageForTests } from '../snapshot-store';
import {
  GymSnapshotUnsupportedError,
  isPermanentSnapshotError,
  loadGymSnapshot,
  storedGymSnapshot,
} from '../use-gym-snapshot';

function memoryStorage() {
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

const FILE = JSON.stringify({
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

function respond(status: number, body = '', etag: string | null = null): typeof fetch {
  return vi.fn(async () => new Response(status === 304 ? null : body, { status, headers: etag ? { etag } : {} }));
}

describe('loadGymSnapshot', () => {
  beforeEach(() => setGymSnapshotStorageForTests(memoryStorage()));

  it('asks plainly the first time, then stores the file with its ETag', async () => {
    const fetchImpl = respond(200, FILE, 'W/"abc"');
    const snapshot = await loadGymSnapshot(undefined, { fetchImpl, now: 1000 });
    expect(snapshot.gyms.map((gym) => gym.slug)).toEqual(['eustonwall']);
    expect(vi.mocked(fetchImpl).mock.calls[0]?.[0]).toBe(GYM_SNAPSHOT_URL);
    const headers = vi.mocked(fetchImpl).mock.calls[0]?.[1]?.headers as Record<string, string>;
    expect(headers['If-None-Match']).toBeUndefined();
    expect(readStoredGymSnapshot()).toEqual({ text: FILE, etag: 'W/"abc"', fetchedAt: 1000 });
    expect(storedGymSnapshot()?.gyms).toHaveLength(1);
  });

  it('revalidates with the stored ETag and keeps the same object on a 304', async () => {
    const previous = await loadGymSnapshot(undefined, { fetchImpl: respond(200, FILE, 'W/"abc"'), now: 1000 });
    const fetchImpl = respond(304);
    const again = await loadGymSnapshot(previous, { fetchImpl, now: 2000 });
    expect(again).toBe(previous);
    const headers = vi.mocked(fetchImpl).mock.calls[0]?.[1]?.headers as Record<string, string>;
    expect(headers['If-None-Match']).toBe('W/"abc"');
    expect(readStoredGymSnapshot()?.fetchedAt).toBe(2000);
  });

  it('never sends an ETag without a copy to keep', async () => {
    await loadGymSnapshot(undefined, { fetchImpl: respond(200, FILE, 'W/"abc"'), now: 1000 });
    const fetchImpl = respond(200, FILE, 'W/"abc"');
    await loadGymSnapshot(undefined, { fetchImpl });
    const headers = vi.mocked(fetchImpl).mock.calls[0]?.[1]?.headers as Record<string, string>;
    expect(headers['If-None-Match']).toBeUndefined();
  });

  it('treats an unreadable version and a 404 as permanent, a 503 as worth a retry', async () => {
    const newer = JSON.stringify({ v: GYM_SNAPSHOT_VERSION + 1, gyms: [] });
    const unsupported = await loadGymSnapshot(undefined, { fetchImpl: respond(200, newer) }).catch((error) => error);
    expect(unsupported).toBeInstanceOf(GymSnapshotUnsupportedError);
    expect(isPermanentSnapshotError(unsupported)).toBe(true);
    expect(readStoredGymSnapshot()).toBeNull();

    const missing = await loadGymSnapshot(undefined, { fetchImpl: respond(404) }).catch((error) => error);
    expect(missing).toBeInstanceOf(GymSnapshotHttpError);
    expect(isPermanentSnapshotError(missing)).toBe(true);

    const busy = await loadGymSnapshot(undefined, { fetchImpl: respond(503) }).catch((error) => error);
    expect(isPermanentSnapshotError(busy)).toBe(false);
  });

  it('opens with nothing when there is no native storage', () => {
    setGymSnapshotStorageForTests(null);
    expect(storedGymSnapshot()).toBeUndefined();
  });
});
