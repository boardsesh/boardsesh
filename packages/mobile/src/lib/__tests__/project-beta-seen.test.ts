import { beforeEach, expect, it, vi } from 'vitest';

const disk = vi.hoisted(() => new Map<string, string>());
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (key: string) => disk.get(key),
    set: (key: string, saved: string) => void disk.set(key, saved),
    remove: (key: string) => disk.delete(key),
  }),
}));

const EARLY = '2026-12-11T10:00:00.000Z';
const LATE = '2026-12-20T10:00:00.000Z';
/** As after a new start of the app. */
const start = async () => {
  vi.resetModules();
  return import('../project-beta-seen');
};

beforeEach(() => disk.clear());

it('keeps a mark over a new start, for the account that made it', async () => {
  const before = await start();
  before.markProjectBetaSeen('alex', 'one', LATE);
  const after = await start();
  expect(after.projectBetaMarks('alex')).toEqual({ one: LATE });
  expect([after.projectBetaMarks('kim'), after.projectBetaMarks(undefined)]).toEqual([{}, {}]);
});

it('never goes back in time', async () => {
  const store = await start();
  store.markProjectBetaSeen('alex', 'one', LATE);
  store.markProjectBetaSeen('alex', 'one', EARLY);
  expect(store.projectBetaMarks('alex')).toEqual({ one: LATE });
});

it('leaves nothing on the phone when it is forgotten, and reads a broken record as none', async () => {
  const store = await start();
  store.markProjectBetaSeen('alex', 'one', LATE);
  store.forgetProjectBetaSeen();
  expect([store.projectBetaMarks('alex'), disk.size]).toEqual([{}, 0]);
  disk.set('seen', '{');
  expect((await start()).projectBetaMarks('alex')).toEqual({});
});

it('keeps the last hundred climbs', async () => {
  const store = await start();
  for (let climb = 0; climb < 101; climb += 1) {
    store.markProjectBetaSeen('alex', `climb-${climb}`, LATE);
  }
  const kept = Object.keys(store.projectBetaMarks('alex'));
  expect([kept.length, kept[0], kept.at(-1)]).toEqual([100, 'climb-1', 'climb-100']);
});
