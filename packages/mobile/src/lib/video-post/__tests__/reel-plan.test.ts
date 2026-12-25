import { describe, expect, it } from 'vitest';
import { changeSticker, newSticker, type VideoEdit } from '@boardsesh/video-edit';
import { reelPlan } from '../reel-plan';

const MB = 1024 * 1024;
const edit = (startMs: number, endMs: number, muted = false): VideoEdit => ({
  version: 1,
  trim: { startMs, endMs },
  muted,
  coverAtMs: null,
  layers: [],
});
const plan = (
  picked: VideoEdit,
  { clipMs = 19_000, bytes = 20 * MB, isDrawn = false, canCut = false, isIphone = true } = {},
) => reelPlan({ edit: picked, clipMs, bytes, isDrawn }, { canCut, isIphone });

describe('what Instagram gets', () => {
  it('is the picked file when nothing was changed', () => {
    expect(plan(edit(0, 19_000), { canCut: true })).toEqual({ cut: false, extra: 'none', fit: 'ok' });
  });

  it('is just the kept part once the phone can cut', () => {
    expect(plan(edit(2_000, 18_000), { canCut: true })).toEqual({ cut: true, extra: 'none', fit: 'ok' });
    expect(plan(edit(0, 19_000, true), { canCut: true })).toMatchObject({ cut: true, extra: 'none' });
  });

  it('is always a copy when something is drawn into it', () => {
    expect(plan(edit(0, 19_000), { canCut: true, isDrawn: true })).toEqual({ cut: true, extra: 'none', fit: 'ok' });
  });

  it('says what it gets too much of when the phone can not cut', () => {
    expect(plan(edit(2_000, 18_000)).extra).toBe('whole');
    expect(plan(edit(0, 19_000, true)).extra).toBe('sound');
    expect(plan(edit(2_000, 18_000, true)).extra).toBe('whole-with-sound');
  });

  it('is made smaller on an iPhone, where the whole file goes over the clipboard', () => {
    expect(plan(edit(0, 19_000), { canCut: true, bytes: 50 * MB }).cut).toBe(true);
    expect(plan(edit(0, 19_000), { canCut: true, bytes: 50 * MB, isIphone: false }).cut).toBe(false);
  });

  it('has to last 3 seconds, counted on what is really sent', () => {
    expect(plan(edit(0, 2_900), { canCut: true }).fit).toBe('too-short');
    // The whole file is long enough, and that is what goes without a cutter.
    expect(plan(edit(0, 2_900)).fit).toBe('ok');
    expect(plan(edit(0, 2_500), { clipMs: 2_500 }).fit).toBe('too-short');
    expect(plan(edit(0, 3_000), { clipMs: 3_000 }).fit).toBe('ok');
    // The queue's own copy of a trim to 3 seconds, as long as it turned out.
    expect(plan(edit(0, 2_990), { clipMs: 2_990.7 }).fit).toBe('ok');
  });

  it('can not be the whole of a long video', () => {
    expect(plan(edit(0, 60_000), { clipMs: 90_000 }).fit).toBe('too-long');
    expect(plan(edit(0, 60_000), { clipMs: 90_000, canCut: true })).toMatchObject({ cut: true, fit: 'ok' });
  });

  it('counts the board before the video, which only a drawn copy has', () => {
    const withBoard = (keptMs: number, beforeMs: number) => {
      const plain = { ...edit(0, keptMs), layers: [newSticker('board', { kind: 'board' })] };
      return changeSticker(plain, 'board', { show: 'before', beforeMs });
    };
    const drawn = { canCut: true, isDrawn: true, clipMs: 90_000 };
    expect(plan(withBoard(60_000, 1_000), drawn).fit).toBe('too-long-with-board');
    expect(plan(withBoard(59_000, 1_000), drawn).fit).toBe('ok');
    expect(plan(withBoard(2_000, 1_000), drawn).fit).toBe('ok');
    // Without the stickers it is the video alone.
    expect(plan(withBoard(60_000, 1_000), { canCut: true, clipMs: 90_000 }).fit).toBe('ok');
    expect(plan(withBoard(2_000, 1_000), { canCut: true, clipMs: 90_000 }).fit).toBe('too-short');
  });
});
