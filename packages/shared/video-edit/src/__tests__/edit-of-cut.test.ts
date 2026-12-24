import { describe, expect, it } from 'vitest';
import {
  addSticker,
  changeSticker,
  coverTime,
  drawingOf,
  editOfCut,
  newSticker,
  parseVideoEdit,
  shownDuring,
  toPostInput,
  type VideoEdit,
} from '..';

/** Seconds 20 to 48 of a clip of 60, with the cover at 31. */
const EDIT: VideoEdit = {
  version: 1,
  trim: { startMs: 20_000, endMs: 48_000 },
  muted: true,
  coverAtMs: 31_000,
  layers: [],
};

describe('the edit for a copy of what is kept', () => {
  it('is all of the copy, with the cover on the same picture', () => {
    expect(editOfCut(EDIT, 28_000)).toEqual({ ...EDIT, trim: { startMs: 0, endMs: 28_000 }, coverAtMs: 11_000 });
  });

  it('keeps the cover inside the copy, which can be a little shorter', () => {
    expect(editOfCut({ ...EDIT, coverAtMs: 48_000 }, 27_960.4)).toMatchObject({
      trim: { startMs: 0, endMs: 27_960 },
      coverAtMs: 27_960,
    });
    expect(editOfCut({ ...EDIT, coverAtMs: 20_000 }, 28_000).coverAtMs).toBe(0);
  });

  it('leaves a cover that nobody picked to be the middle', () => {
    const copy = editOfCut({ ...EDIT, coverAtMs: null }, 28_000);
    expect(copy.coverAtMs).toBeNull();
    expect(coverTime(copy)).toBe(coverTime({ ...EDIT, coverAtMs: null }) - EDIT.trim.startMs);
  });

  it('posts as a whole video', () => {
    expect(toPostInput(editOfCut(EDIT, 28_000.7), 28_000.7)).toEqual({
      trimStartMs: null,
      trimEndMs: null,
      muted: true,
      coverAtMs: 11_000,
    });
  });

  // 60 seconds at 59.94 frames a second end a frame later. The app refuses to read back a longer trim.
  it('can be read back when 60 seconds became a frame more', () => {
    const longest = { ...EDIT, trim: { startMs: 0, endMs: 60_000 } };
    const copy = editOfCut(longest, 60_016.7);
    expect(copy.trim).toEqual({ startMs: 0, endMs: 60_000 });
    expect(parseVideoEdit(JSON.parse(JSON.stringify(copy)), 60_016.7)).toEqual(copy);
  });

  it('shows every sticker at the same moments of the finished video', () => {
    const stickers = (['whole', 'start', 'end'] as const).reduce((edit, show, index) => {
      const id = `${index}`;
      return changeSticker(addSticker(edit, newSticker(id, { kind: 'flash' })), id, { show });
    }, EDIT);
    const copy = editOfCut(stickers, 28_000);
    const sizes = { 0: { width: 100 }, 1: { width: 100 }, 2: { width: 100 } };
    expect(copy.layers).toBe(stickers.layers);
    expect(drawingOf(copy, 9 / 16, sizes)).toEqual(drawingOf(stickers, 9 / 16, sizes));
    expect(shownDuring('end', copy.trim)).toEqual({ startMs: 25_000, endMs: 28_000 });
  });
});
