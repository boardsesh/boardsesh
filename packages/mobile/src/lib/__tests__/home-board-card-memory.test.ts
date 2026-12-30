import { beforeEach, expect, it, vi } from 'vitest';

const disk = vi.hoisted(() => new Map<string, string>());
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (key: string) => disk.get(key),
    set: (key: string, saved: string) => void disk.set(key, saved),
    remove: (key: string) => disk.delete(key),
  }),
}));

const card = { height: 261, windowWidth: 402, fontScale: 1 };
/** The app starts again with what is on the phone. */
const launch = async () => {
  vi.resetModules();
  return import('../home-board-card-memory');
};

beforeEach(() => disk.clear());

it('is there on the next launch, for the same width and text size alone', async () => {
  (await launch()).rememberBoardCardHeight(card);
  const { rememberedBoardCardHeight } = await launch();
  expect(rememberedBoardCardHeight(402, 1)).toBe(261);
  expect(rememberedBoardCardHeight(874, 1)).toBeNull();
  expect(rememberedBoardCardHeight(402, 1.353)).toBeNull();
});

it('follows the card when another board makes it taller', async () => {
  const memory = await launch();
  memory.rememberBoardCardHeight(card);
  memory.rememberBoardCardHeight({ ...card, height: 286 });
  expect(memory.rememberedBoardCardHeight(402, 1)).toBe(286);
});

it('goes at sign-out, from the phone too', async () => {
  const memory = await launch();
  memory.rememberBoardCardHeight(card);
  memory.forgetBoardCardHeight();
  expect(memory.rememberedBoardCardHeight(402, 1)).toBeNull();
  expect(disk.size).toBe(0);
});

it.each([
  'not json',
  '{"height":"261","windowWidth":402,"fontScale":1}',
  '{"height":0,"windowWidth":402,"fontScale":1}',
])('takes nothing from a broken copy: %s', async (saved) => {
  disk.set('height', saved);
  expect((await launch()).rememberedBoardCardHeight(402, 1)).toBeNull();
});
