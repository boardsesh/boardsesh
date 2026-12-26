// The liked list's remembered sort carried to Climb later (#6002), through the
// real settings store and the real read and write of a list's sort.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SmartListSelection } from '../../lib/playlists/smart-list-view';
import type { StoredListSort } from '../types';

const mockStorage = new Map<string, string>();

vi.mock('react-native-mmkv', () => ({
  createMMKV: vi.fn(() => ({
    getString: (key: string) => mockStorage.get(key),
    set: (key: string, value: string) => mockStorage.set(key, value),
    remove: (key: string) => mockStorage.delete(key),
    clearAll: () => mockStorage.clear(),
  })),
}));

const HARDEST = { sortBy: 'difficulty', sortOrder: 'desc' };
const OWN_ORDER = { sortBy: 'position', sortOrder: 'asc' };
const liked = (sort: { sortBy: string; sortOrder: string } = HARDEST) => ({ listKey: 'smart:LIKED_CLIMBS', ...sort });

const store = (...entries: unknown[]) => mockStorage.set('playlistSortsV1', JSON.stringify({ entries }));
const storedEntries = () =>
  (JSON.parse(mockStorage.get('playlistSortsV1') ?? '{"entries":[]}') as { entries: StoredListSort[] }).entries;

/** Starts the app again: the settings store is imported afresh over the same storage. */
async function launch() {
  vi.resetModules();
  const [memory, { smartListSortModelFor, smartSortMemoryKey }] = await Promise.all([
    import('../../lib/playlists/playlist-sort-memory'),
    import('../../lib/playlists/smart-list-view'),
  ]);
  const model = smartListSortModelFor('CLIMB_LATER');
  const key = smartSortMemoryKey('CLIMB_LATER');
  return {
    sort: () => memory.readListSort(key, model),
    pick: (sort: SmartListSelection['sort']) => memory.writeListSort(key, sort, model),
  };
}

beforeEach(() => mockStorage.clear());

describe("the liked list's sort on Climb later", () => {
  it('is there on the first launch, and the old entry stays for an older bundle', async () => {
    const other = { listKey: 'playlist:a', sortBy: 'name', sortOrder: 'asc' };
    store(other, liked());

    expect((await launch()).sort()).toEqual(HARDEST);
    expect(storedEntries()).toEqual([other, { ...HARDEST, listKey: 'smart:CLIMB_LATER' }, liked()]);
  });

  it("does not come back once the climber picks the list's own order", async () => {
    store(liked());
    (await launch()).pick({ sortBy: 'position', sortOrder: 'asc' });

    expect((await launch()).sort()).toEqual(OWN_ORDER);
    expect(storedEntries()).toEqual([liked()]);
  });

  it('gives way to a sort already picked on Climb later, now and after that one is dropped', async () => {
    const own = { listKey: 'smart:CLIMB_LATER', sortBy: 'name', sortOrder: 'asc' };
    store(liked(), own);

    const list = await launch();
    expect(list.sort()).toEqual({ sortBy: 'name', sortOrder: 'asc' });
    expect(storedEntries()).toEqual([liked(), own]);

    list.pick({ sortBy: 'position', sortOrder: 'asc' });
    expect((await launch()).sort()).toEqual(OWN_ORDER);
  });

  it.each([
    ['a sort Climb later does not offer', liked({ sortBy: 'popular', sortOrder: 'desc' })],
    ['an entry with no sort in it', { listKey: 'smart:LIKED_CLIMBS' }],
  ])("opens on the list's own order for %s", async (_what, entry) => {
    store(entry);
    expect((await launch()).sort()).toEqual(OWN_ORDER);
  });

  it('keeps every other remembered sort when the memory is full', async () => {
    const others = Array.from({ length: 99 }, (_unused, index) => ({ ...HARDEST, listKey: `playlist:${index}` }));
    store(...others, liked());
    expect((await launch()).sort()).toEqual(HARDEST);
    expect(storedEntries().map(({ listKey }) => listKey)).toEqual(expect.arrayContaining(others.map((o) => o.listKey)));
  });

  it.each([
    ['nothing stored', undefined],
    ['no sort on the liked list', { entries: [{ ...HARDEST, listKey: 'playlist:a' }] }],
    ['a stored value of the wrong shape', 'garbage'],
    ['entries of the wrong shape', { entries: [null, 7] }],
  ])('writes nothing with %s', async (_what, stored) => {
    if (stored !== undefined) {
      mockStorage.set('playlistSortsV1', JSON.stringify(stored));
    }
    const before = [...mockStorage];
    expect((await launch()).sort()).toEqual(OWN_ORDER);
    expect([...mockStorage]).toEqual(before);
  });
});
