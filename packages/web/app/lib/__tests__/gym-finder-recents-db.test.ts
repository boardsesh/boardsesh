import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  GYM_FINDER_RECENTS_KEY,
  MAX_GYM_FINDER_RECENTS,
  readGymFinderRecents,
  withRecent,
  writeGymFinderRecents,
  type GymFinderRecent,
} from '../gym-finder-recents-db';

const store = vi.hoisted(() => new Map<string, unknown>());
vi.mock('../user-preferences-db', () => ({
  getPreference: async (key: string) => store.get(key) ?? null,
  setPreference: async (key: string, value: unknown) => {
    store.set(key, value);
  },
  removePreference: async (key: string) => {
    store.delete(key);
  },
}));

const gym = (slug: string): GymFinderRecent => ({ kind: 'gym', slug, name: slug });
const place = (label: string): GymFinderRecent => ({ kind: 'place', label, lat: 51.5, lng: -0.12 });

beforeEach(() => {
  store.clear();
});

describe('withRecent', () => {
  it('puts the pick first and keeps one copy of it', () => {
    expect(withRecent([gym('a'), gym('b')], gym('b'))).toEqual([gym('b'), gym('a')]);
  });

  it('treats a town label the same whatever its case', () => {
    expect(withRecent([place('London, England')], place('london, england'))).toEqual([place('london, england')]);
  });

  it('keeps five', () => {
    const many = ['a', 'b', 'c', 'd', 'e'].map(gym);
    const next = withRecent(many, gym('f'));
    expect(next).toHaveLength(MAX_GYM_FINDER_RECENTS);
    expect(next[0]).toEqual(gym('f'));
    expect(next).not.toContainEqual(gym('e'));
  });
});

describe('readGymFinderRecents', () => {
  it('reads back what this login wrote', async () => {
    await writeGymFinderRecents('user-1:session-1', [gym('a'), place('Leeds')]);
    expect(await readGymFinderRecents('user-1:session-1')).toEqual([gym('a'), place('Leeds')]);
  });

  it('drops a list another login wrote, so one climber never sees another’s home wall', async () => {
    await writeGymFinderRecents('user-1:session-1', [gym('my-garage')]);

    expect(await readGymFinderRecents('anonymous')).toEqual([]);
    expect(store.has(GYM_FINDER_RECENTS_KEY)).toBe(false);
  });

  it('skips entries it cannot read and anything past five', async () => {
    store.set(GYM_FINDER_RECENTS_KEY, {
      owner: 'anonymous',
      recents: [
        gym('a'),
        { kind: 'gym', slug: 3 },
        { kind: 'place', label: 'Nowhere', lat: Number.NaN, lng: 0 },
      ].concat(['b', 'c', 'd', 'e', 'f'].map(gym)),
    });

    expect(
      (await readGymFinderRecents('anonymous')).map((recent) => (recent.kind === 'gym' ? recent.slug : '')),
    ).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('reads nothing stored as nothing', async () => {
    expect(await readGymFinderRecents('anonymous')).toEqual([]);
  });
});
