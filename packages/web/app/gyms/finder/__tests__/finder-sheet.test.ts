import { describe, expect, it } from 'vite-plus/test';
import { NEXT_SNAP, snapAt } from '../finder-sheet';

const OFFSETS = { peek: 0, half: 380, full: 700 };

describe('snapAt', () => {
  it('names the snap a scroll rests on, within a couple of pixels', () => {
    expect(snapAt(0, OFFSETS)).toBe('peek');
    expect(snapAt(381.5, OFFSETS)).toBe('half');
    expect(snapAt(698, OFFSETS)).toBe('full');
  });

  it('is null between two snaps, mid-drag', () => {
    expect(snapAt(200, OFFSETS)).toBeNull();
  });
});

describe('the handle', () => {
  it('steps peek → half → full → peek', () => {
    expect(NEXT_SNAP.peek).toBe('half');
    expect(NEXT_SNAP.half).toBe('full');
    expect(NEXT_SNAP.full).toBe('peek');
  });
});
