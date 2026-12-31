// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Archive } from '../../../lib/attempts/use-archive';

type Size = { maxWidth: number; maxHeight: number };
const take = vi.hoisted(() => vi.fn(async (_at: number[], { maxWidth }: Size) => [{ side: maxWidth }]));
vi.mock('../../../lib/climb-videos/video-still', () => ({
  openForStill: (_uri: string, use: (player: object) => Promise<unknown>) => use({ generateThumbnailsAsync: take }),
}));

import { TILE_SIDE, useAttemptPicture } from '../use-attempt-picture';

const archive = { current: () => true, uri: (id: string) => `file:///${id}` } as unknown as Archive;
const video = { id: 'long', coverMs: 45_000, durationMs: 90_000, local: true };
afterEach(cleanup);

it('shows the picture from the list until a larger one is read, and keeps both', async () => {
  const listed = renderHook(() => useAttemptPicture(archive, video));
  await waitFor(() => expect(listed.result.current.source).toEqual({ side: 192 }));
  const large = renderHook(() => useAttemptPicture(archive, video, true, 1080));
  expect(large.result.current.source).toEqual({ side: 192 });
  await waitFor(() => expect(large.result.current.source).toEqual({ side: 1080 }));
  expect(renderHook(() => useAttemptPicture(archive, video)).result.current.source).toEqual({ side: 192 });
  expect(take).toHaveBeenCalledTimes(2);
});

it('keeps one large picture at most, and it takes no place from those in the list', async () => {
  take.mockClear();
  const other = { current: () => true, uri: (id: string) => `file:///${id}` } as unknown as Archive;
  const look = async (id: string, side?: number) => {
    const { result, unmount } = renderHook(() => useAttemptPicture(other, { ...video, id }, true, side));
    await waitFor(() => expect(result.current.source).toEqual({ side: side ?? 192 }));
    unmount();
  };
  const ids = Array.from({ length: 50 }, (_, index) => `clip${index}`);
  for (const id of ids) {
    await look(id);
  }
  await look('clip0', 1080);
  await look('clip1', 1080);
  await look('clip1', 1080);
  expect(take).toHaveBeenCalledTimes(52);
  for (const id of ids) {
    await look(id);
  }
  expect(take).toHaveBeenCalledTimes(52);
  await look('clip0', 1080);
  expect(take).toHaveBeenCalledTimes(53);
});

it('keeps those of a grid for what is on screen, however long the import is', async () => {
  take.mockClear();
  const other = { current: () => true, uri: (id: string) => `file:///${id}` } as unknown as Archive;
  const look = async (index: number) => {
    const tile = { ...video, id: `clip${index}` };
    const { result, unmount } = renderHook(() => useAttemptPicture(other, tile, true, TILE_SIDE));
    await waitFor(() => expect(result.current.source).toEqual({ side: TILE_SIDE }));
    unmount();
  };
  for (let index = 0; index < 60; index += 1) {
    await look(index);
  }
  expect(take).toHaveBeenCalledTimes(60);
  await look(59 - 23);
  expect(take).toHaveBeenCalledTimes(60);
  await look(59 - 24);
  expect(take).toHaveBeenCalledTimes(61);
});
