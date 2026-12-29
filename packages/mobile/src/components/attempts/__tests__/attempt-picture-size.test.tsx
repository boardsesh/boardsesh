// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Archive } from '../../../lib/attempts/use-archive';

type Size = { maxWidth: number; maxHeight: number };
const take = vi.hoisted(() => vi.fn(async (_at: number[], { maxWidth }: Size) => [{ side: maxWidth }]));
vi.mock('../../../lib/climb-videos/video-still', () => ({
  openForStill: (_uri: string, use: (player: object) => Promise<unknown>) => use({ generateThumbnailsAsync: take }),
}));

import { useAttemptPicture } from '../use-attempt-picture';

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
