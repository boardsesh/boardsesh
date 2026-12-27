import { describe, expect, it } from 'vitest';
import { coverTime, defaultEdit, moveCover, moveTrim, nudge, reach, toPostInput, type VideoEdit } from '..';

const edit = (startMs: number, endMs: number, coverAtMs: number | null = null): VideoEdit => ({
  version: 1,
  trim: { startMs, endMs },
  muted: true,
  coverAtMs,
  layers: [],
});

describe('defaultEdit', () => {
  it('starts without sound', () => {
    expect(defaultEdit(22_400).muted).toBe(true);
  });

  it('keeps all of a clip up to 60 seconds', () => {
    expect(defaultEdit(22_400)).toEqual(edit(0, 22_400));
    expect(defaultEdit(60_000)).toEqual(edit(0, 60_000));
  });

  it('opens on the last 60 seconds of a longer clip', () => {
    expect(defaultEdit(95_500.7)).toEqual(edit(35_500, 95_500));
  });

  it('keeps a clip of under a second whole', () => {
    expect(defaultEdit(640)).toEqual(edit(0, 640));
    expect(defaultEdit(-5)).toEqual(edit(0, 0));
  });
});

describe('moveTrim', () => {
  const clipMs = 90_000;

  it('moves only the end that is dragged while the trim fits', () => {
    expect(moveTrim(edit(10_000, 40_000), clipMs, 'start', 12_345.6).trim).toEqual({ startMs: 12_346, endMs: 40_000 });
    expect(moveTrim(edit(10_000, 40_000), clipMs, 'end', 30_000).trim).toEqual({ startMs: 10_000, endMs: 30_000 });
  });

  it('stops three seconds short of the other end, the least that Reels takes', () => {
    expect(moveTrim(edit(10_000, 40_000), clipMs, 'start', 80_000).trim).toEqual({ startMs: 37_000, endMs: 40_000 });
    expect(moveTrim(edit(10_000, 40_000), clipMs, 'end', 0).trim).toEqual({ startMs: 10_000, endMs: 13_000 });
  });

  it('stops at the ends of the clip', () => {
    expect(moveTrim(edit(10_000, 40_000), clipMs, 'start', -500).trim).toEqual({ startMs: 0, endMs: 40_000 });
    expect(moveTrim(edit(40_000, 80_000), clipMs, 'end', 200_000).trim).toEqual({ startMs: 40_000, endMs: 90_000 });
  });

  it('brings the other end along past 60 seconds', () => {
    expect(moveTrim(edit(30_000, 90_000), clipMs, 'start', 5_000).trim).toEqual({ startMs: 5_000, endMs: 65_000 });
    expect(moveTrim(edit(0, 60_000), clipMs, 'end', 82_000).trim).toEqual({ startMs: 22_000, endMs: 82_000 });
  });

  it('keeps a picked cover inside what is kept, and leaves an unpicked one alone', () => {
    expect(moveTrim(edit(0, 40_000, 5_000), clipMs, 'start', 8_000).coverAtMs).toBe(8_000);
    expect(moveTrim(edit(0, 40_000, 39_000), clipMs, 'end', 20_000).coverAtMs).toBe(20_000);
    expect(moveTrim(edit(0, 40_000), clipMs, 'start', 8_000).coverAtMs).toBeNull();
  });

  it('hands back the same edit when nothing moved', () => {
    const before = edit(0, 40_000);
    expect(moveTrim(before, clipMs, 'start', -200)).toBe(before);
  });

  it('cannot trim a clip that is shorter than the shortest trim', () => {
    const short = defaultEdit(2_400);
    expect(moveTrim(short, 2_400, 'start', 300)).toBe(short);
    expect(moveTrim(short, 2_400, 'end', 300)).toBe(short);
  });
});

describe('the cover', () => {
  it('is the middle of what is kept until one is picked', () => {
    expect(coverTime(edit(10_000, 21_001))).toBe(15_501);
    expect(coverTime(edit(10_000, 21_001, 11_000))).toBe(11_000);
  });

  it('stays inside what is kept', () => {
    expect(moveCover(edit(10_000, 20_000), 3_000).coverAtMs).toBe(10_000);
    expect(moveCover(edit(10_000, 20_000), 33_000).coverAtMs).toBe(20_000);
    const picked = edit(10_000, 20_000, 20_000);
    expect(moveCover(picked, 33_000)).toBe(picked);
  });
});

describe('nudge', () => {
  it('steps each control from where it is', () => {
    const before = edit(10_000, 20_000);
    expect(nudge(before, 30_000, 'start', 500).trim.startMs).toBe(10_500);
    expect(nudge(before, 30_000, 'end', -500).trim.endMs).toBe(19_500);
    expect(nudge(before, 30_000, 'cover', -100).coverAtMs).toBe(14_900);
  });

  it('obeys the same limits as dragging', () => {
    const before = edit(17_200, 20_200);
    expect(nudge(before, 30_000, 'start', 500)).toBe(before);
    expect(nudge(edit(0, 60_000), 90_000, 'end', 500).trim).toEqual({ startMs: 500, endMs: 60_500 });
  });
});

describe('reach', () => {
  it('says how far each control can go', () => {
    const at = edit(10_000, 20_000);
    expect(reach(at, 30_000, 'start')).toEqual([0, 17_000]);
    expect(reach(at, 30_000, 'end')).toEqual([13_000, 30_000]);
    expect(reach(at, 30_000, 'cover')).toEqual([10_000, 20_000]);
  });
});

describe('toPostInput', () => {
  it('sends no trim for the whole clip', () => {
    expect(toPostInput(defaultEdit(22_400.9), 22_400.9)).toEqual({
      trimStartMs: null,
      trimEndMs: null,
      muted: true,
      coverAtMs: null,
    });
  });

  it('sends both ends when either is trimmed', () => {
    const trimmed = { ...edit(0, 20_000, 4_000), muted: false };
    expect(toPostInput(trimmed, 30_000)).toEqual({ trimStartMs: 0, trimEndMs: 20_000, muted: false, coverAtMs: 4_000 });
    expect(toPostInput(edit(500, 30_000), 30_000)).toMatchObject({ trimStartMs: 500, trimEndMs: 30_000 });
  });
});

it('keeps the end of a long private take while nudging the start', () => {
  const original = edit(0, 180000);
  expect(nudge(original, 180000, 'start', 33, 180000).trim).toEqual({ startMs: 33, endMs: 180000 });
  expect(nudge(original, 180000, 'start', 33).trim.endMs).toBe(60033);
});
