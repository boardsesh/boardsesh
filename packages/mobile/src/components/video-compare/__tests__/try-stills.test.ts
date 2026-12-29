import { afterEach, expect, it, vi } from 'vitest';
import type { VideoThumbnail } from 'expo-video';
import { takeTryStills } from '../try-stills';

const still = (name: string) => ({ name }) as unknown as VideoThumbnail;
const player = (currentTime: number, take: () => Promise<VideoThumbnail[]>) => ({
  currentTime,
  generateThumbnailsAsync: vi.fn(take),
});
afterEach(() => vi.useRealTimers());

it('takes what each player shows', async () => {
  const [a, b] = [player(3.5, async () => [still('a')]), player(7, async () => [still('b')])];
  expect(await takeTryStills({ a, b })).toEqual({ a: { name: 'a' }, b: { name: 'b' } });
  expect(a.generateThumbnailsAsync).toHaveBeenCalledWith([3.5], expect.anything());
});

it('leaves out one that fails, and never fails itself', async () => {
  const a = player(0, () => Promise.reject(new Error('codec')));
  expect(await takeTryStills({ a, b: player(0, async () => [still('b')]) })).toEqual({ b: { name: 'b' } });
});

it('stops waiting for one that takes long', async () => {
  vi.useFakeTimers();
  const taken = takeTryStills({ a: player(0, async () => [still('a')]), b: player(0, () => new Promise(() => {})) });
  await vi.advanceTimersByTimeAsync(800);
  expect(await taken).toEqual({ a: { name: 'a' } });
});
