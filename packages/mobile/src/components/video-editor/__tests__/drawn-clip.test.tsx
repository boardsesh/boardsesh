// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DrawClipRequest } from '../../../lib/video-edit/draw-clip';

const { phone } = vi.hoisted(() => ({
  phone: { drawn: [] as DrawClipRequest[], onSheet: [] as unknown[], wait: async () => ({}) },
}));
vi.mock('../../../lib/video-edit/draw-clip', () => ({
  drawClip: async (request: DrawClipRequest) => {
    phone.drawn.push(request);
    return { uri: 'drawn.mp4', seconds: 28 };
  },
}));
vi.mock('../sticker-climb', () => ({ useStickerClimb: () => null }));
vi.mock('../use-sticker-sheet', () => ({
  useStickerSheet: ({ layers }: { layers: unknown }) => {
    phone.onSheet.push(layers);
    return { sheet: 'the stickers', waitForStickers: phone.wait };
  },
}));

import { addSticker, defaultEdit, editOfCut, newSticker } from '@boardsesh/video-edit';
import type { VideoPostTarget } from '../../video-post/video-post-target';
import { useDrawnClip } from '../use-drawn-clip';

/** What the climber did: seconds 20 to 48 of a minute, with a sticker on it. */
const edit = {
  ...addSticker(defaultEdit(60_000), newSticker('1', { kind: 'flash' })),
  trim: { startMs: 20_000, endMs: 48_000 },
};
const open = (isDrawn: boolean) =>
  renderHook(() => useDrawnClip({ target: {} as VideoPostTarget, edit, aspect: 9 / 16, generation: 1, isDrawn })).result
    .current;

beforeEach(() => Object.assign(phone, { drawn: [], onSheet: [] }));
afterEach(cleanup);

it('draws on the file it is given, with the edit for that file', async () => {
  const { draw, sheet } = open(true);
  expect([sheet, phone.onSheet]).toEqual(['the stickers', [edit.layers]]);
  // The queue's copy holds only those 28 seconds.
  const fitting = editOfCut(edit, 28_000);
  const { signal } = new AbortController();
  const onProgress = () => {};
  expect(await draw?.('kept.mp4', fitting, { signal, onProgress })).toEqual({ uri: 'drawn.mp4', seconds: 28 });
  expect(phone.drawn).toEqual([
    {
      sourceUri: 'kept.mp4',
      edit: fitting,
      aspect: 9 / 16,
      generation: 1,
      waitForStickers: phone.wait,
      signal,
      onProgress,
    },
  ]);
  expect(phone.drawn[0].edit.trim).toEqual({ startMs: 0, endMs: 28_000 });
});

it('lays nothing out for a video that goes along as it is', () => {
  expect(open(false)).toEqual({ draw: null, sheet: null });
  expect(phone.onSheet).toEqual([[]]);
});
