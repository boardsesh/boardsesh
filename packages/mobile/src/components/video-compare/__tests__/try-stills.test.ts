// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { VideoThumbnail } from 'expo-video';

const flag = vi.hoisted(() => ({ isOn: true }));
vi.mock('../../../lib/long-tasks/long-tasks-flag', () => ({ isLongTasksOn: () => flag.isOn }));

import type { ComparedVideo } from '../../../lib/video-compare/comparison';
import { applyPlayerTrim } from '../player-trim';
import { takeTryStills, useTryStills } from '../try-stills';

const still = (name: string) => ({ name }) as unknown as VideoThumbnail;
const player = (take: () => Promise<VideoThumbnail[]>) => ({ generateThumbnailsAsync: vi.fn(take) });
const videos = { a: { seconds: 7 }, b: { seconds: 20 } };
beforeEach(() => {
  flag.isOn = true;
});
afterEach(cleanup);

it('takes the middle of each try, in the time of its file', async () => {
  const [a, b] = [player(async () => [still('a')]), player(async () => [still('b')])];
  applyPlayerTrim(b, { seconds: 20, attempt: { startMs: 30_000 } } as ComparedVideo);
  expect(await takeTryStills({ a, b }, videos)).toEqual({ a: { name: 'a' }, b: { name: 'b' } });
  expect(a.generateThumbnailsAsync).toHaveBeenCalledWith([3.5], expect.anything());
  expect(b.generateThumbnailsAsync).toHaveBeenCalledWith([40], expect.anything());
});

it('leaves out one that fails, and never fails itself', async () => {
  const a = player(() => Promise.reject(new Error('codec')));
  expect(await takeTryStills({ a, b: player(async () => [still('b')]) }, videos)).toEqual({ b: { name: 'b' } });
});

const open = (players: Parameters<typeof takeTryStills>[0]) =>
  renderHook(({ ready }) => useTryStills(players, { ...videos }, ready), { initialProps: { ready: false } });

it('reads them once, when the players are ready, and never when they are asked for', async () => {
  const players = { a: player(async () => [still('a')]), b: player(async () => []) };
  const { result, rerender } = open(players);
  expect(result.current()).toBeUndefined();
  rerender({ ready: true });
  rerender({ ready: false });
  rerender({ ready: true });
  expect(await result.current()).toEqual({ a: { name: 'a' } });
  expect(players.a.generateThumbnailsAsync).toHaveBeenCalledOnce();
});

it('reads nothing with the flag off', () => {
  flag.isOn = false;
  const players = { a: player(async () => []), b: player(async () => []) };
  const { result, rerender } = open(players);
  rerender({ ready: true });
  expect([result.current(), players.a.generateThumbnailsAsync.mock.calls.length]).toEqual([undefined, 0]);
});
