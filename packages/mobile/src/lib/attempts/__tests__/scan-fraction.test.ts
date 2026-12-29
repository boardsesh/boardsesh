import { describe, expect, it } from 'vitest';
import { FIRST_VIDEO_MS, scanFraction } from '../scan-fraction';

describe('how far the check of how videos end is', () => {
  it('counts the videos checked', () => {
    expect(scanFraction({ checked: 3, total: 12 })).toBe(0.25);
    expect(scanFraction({ checked: 0, total: 0 })).toBe(0);
    expect(scanFraction({ checked: 13, total: 12 })).toBe(1);
  });

  it('moves within a video by the time one takes, and stops short of the next whole one', () => {
    expect(scanFraction({ checked: 0, total: 10 }, FIRST_VIDEO_MS / 2)).toBe(0.05);
    expect(scanFraction({ checked: 0, total: 10 }, FIRST_VIDEO_MS * 5)).toBe(0.09);
    expect(scanFraction({ checked: 3, total: 10 }, 5_000, 10_000)).toBe(0.35);
    // Every video read: nothing left to estimate.
    expect(scanFraction({ checked: 10, total: 10 }, 5_000)).toBe(1);
  });
});
