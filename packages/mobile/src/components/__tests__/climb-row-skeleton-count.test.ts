import { describe, expect, it, vi } from 'vitest';

// `theme/tokens` reaches `ios-colors`, which calls these at module load.
vi.mock('react-native', () => ({
  Platform: { OS: 'android', select: () => undefined },
  PlatformColor: (name: string) => name,
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
}));

import { climbListThumbnailSize } from '../climb-list-thumbnail-metrics';
import { climbRowSkeletonCount, climbRowThumbnailRowHeight } from '../climb-row-layout';

const TWO_COLUMNS = climbListThumbnailSize(2);

describe('climbRowSkeletonCount', () => {
  it('keeps the count for a row of the default height', () => {
    expect(climbRowSkeletonCount(10, 112)).toBe(10);
    expect(climbRowSkeletonCount(6, 112)).toBe(6);
  });

  it('draws as many shorter rows as cover the same height, rounded up', () => {
    // 10 × 112 = 1120pt.
    expect(climbRowSkeletonCount(10, 58)).toBe(20);
    expect(climbRowSkeletonCount(10, 44)).toBe(26);
    expect(climbRowSkeletonCount(10, 84)).toBe(14);
    expect(climbRowSkeletonCount(6, 44)).toBe(16);
  });

  it('never draws fewer than the default count for a taller row', () => {
    expect(climbRowSkeletonCount(10, 138)).toBe(10);
  });

  it('measures against the two-column row (128pt) when the list draws that cell', () => {
    expect(climbRowThumbnailRowHeight()).toBe(112);
    expect(climbRowThumbnailRowHeight(TWO_COLUMNS)).toBe(128);
    expect(climbRowSkeletonCount(10, 128, TWO_COLUMNS)).toBe(10);
    // 10 × 128 = 1280pt of text-only rows.
    expect(climbRowSkeletonCount(10, 58, TWO_COLUMNS)).toBe(23);
  });

  it('keeps the default count for a height that makes no sense', () => {
    expect(climbRowSkeletonCount(10, 0)).toBe(10);
    expect(climbRowSkeletonCount(10, -5)).toBe(10);
    expect(climbRowSkeletonCount(10, Number.NaN)).toBe(10);
  });
});
