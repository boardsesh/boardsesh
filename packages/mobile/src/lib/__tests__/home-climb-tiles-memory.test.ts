import { beforeEach, expect, it, vi } from 'vitest';

const disk = vi.hoisted(() => new Map<string, string>());
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (key: string) => disk.get(key),
    set: (key: string, saved: string) => void disk.set(key, saved),
    remove: (key: string) => disk.delete(key),
  }),
}));

const tiles = { height: 56, windowWidth: 402, fontScale: 1 };
/** The app starts again with what is on the phone. */
const launch = async () => {
  vi.resetModules();
  return import('../home-climb-tiles-memory');
};

beforeEach(() => disk.clear());

it('is there on the next launch, for the same width and text size alone', async () => {
  (await launch()).rememberClimbTilesHeight(tiles);
  const { rememberedClimbTilesHeight } = await launch();
  expect(rememberedClimbTilesHeight(402, 1)).toBe(56);
  expect(rememberedClimbTilesHeight(874, 1)).toBeNull();
  expect(rememberedClimbTilesHeight(402, 1.353)).toBeNull();
});

it('follows the tiles when a running session makes them taller', async () => {
  const memory = await launch();
  memory.rememberClimbTilesHeight(tiles);
  memory.rememberClimbTilesHeight({ ...tiles, height: 74 });
  expect(memory.rememberedClimbTilesHeight(402, 1)).toBe(74);
});

it('goes at sign-out, from the phone too', async () => {
  const memory = await launch();
  memory.rememberClimbTilesHeight(tiles);
  memory.forgetClimbTilesHeight();
  expect(memory.rememberedClimbTilesHeight(402, 1)).toBeNull();
  expect(disk.size).toBe(0);
});

it.each([
  'not json',
  '{"height":"56","windowWidth":402,"fontScale":1}',
  '{"height":0,"windowWidth":402,"fontScale":1}',
])('takes nothing from a broken copy: %s', async (saved) => {
  disk.set('height', saved);
  expect((await launch()).rememberedClimbTilesHeight(402, 1)).toBeNull();
});
