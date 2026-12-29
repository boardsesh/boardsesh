import { describe, expect, it, vi } from 'vitest';

// `theme/tokens` reaches `ios-colors`, which calls these at module load.
vi.mock('react-native', () => ({
  Platform: { OS: 'android', select: () => undefined },
  PlatformColor: (name: string) => name,
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
}));

import { climbNameMaxFontScale, climbRowNameWidth, climbRowStacksGrade } from '../climb-row-large-text';

const PIXEL_WIDTH = 411;

describe('climbRowStacksGrade', () => {
  it.each([
    { label: 'a phone at default text', fontScale: 1, rowWidth: PIXEL_WIDTH, stacks: false },
    { label: 'a phone at 130%', fontScale: 1.3, rowWidth: PIXEL_WIDTH, stacks: false },
    { label: 'a phone at 200%', fontScale: 2, rowWidth: PIXEL_WIDTH, stacks: true },
    { label: 'a phone at 200% text and the largest display size', fontScale: 2, rowWidth: 320, stacks: true },
    { label: 'a tablet at 200%', fontScale: 2, rowWidth: 800, stacks: false },
    { label: 'a narrow row below the large-text threshold', fontScale: 1.2, rowWidth: 280, stacks: false },
  ])('$label: $stacks', ({ fontScale, rowWidth, stacks }) => {
    expect(climbRowStacksGrade({ fontScale, rowWidth, allowNameWrapping: true })).toBe(stacks);
  });

  it('never stacks in a drag-reorder host, nor before the width is known', () => {
    expect(climbRowStacksGrade({ fontScale: 2, rowWidth: PIXEL_WIDTH, allowNameWrapping: false })).toBe(false);
    expect(climbRowStacksGrade({ fontScale: 2, rowWidth: undefined, allowNameWrapping: true })).toBe(false);
  });
});

describe('climbRowNameWidth', () => {
  // The ⋮ is 48dp here, 14 of it in the gutter, after a 12dp gap: 46.
  it('takes off the gutters, the thumbnail and the ⋮, and the grade column only while there is one', () => {
    const stacked = climbRowNameWidth({ rowWidth: 411, fontScale: 2, thumbnailWidth: 60, stacksGrade: true });
    expect(stacked).toBe(411 - 32 - 72 - 46);
    expect(climbRowNameWidth({ rowWidth: 411, fontScale: 2, thumbnailWidth: 60, stacksGrade: false })).toBe(
      stacked - 128 - 12,
    );
    expect(climbRowNameWidth({ rowWidth: 411, fontScale: 2, thumbnailWidth: 0, stacksGrade: true })).toBe(stacked + 72);
  });
});

describe('climbNameMaxFontScale', () => {
  it('lets short words grow all the way and stops a long one where it still fits', () => {
    expect(climbNameMaxFontScale('Moon walk', 263, 17)).toBeGreaterThan(2);
    const cap = climbNameMaxFontScale('Straightforwardness', 263, 17);
    expect(cap).toBeGreaterThanOrEqual(1);
    expect(cap).toBeLessThan(2);
  });

  it('measures the longest word, not the name: spaces, hyphens and CJK all break', () => {
    const alone = climbNameMaxFontScale('Watermelon', 263, 17);
    expect(climbNameMaxFontScale('The Watermelon sit', 263, 17)).toBe(alone);
    expect(climbNameMaxFontScale('sit-Watermelon', 263, 17)).toBe(alone);
    expect(climbNameMaxFontScale('横渡抱石題目横渡抱石題目', 263, 17)).toBe(Infinity);
  });

  it('never shrinks a name below its default size', () => {
    expect(climbNameMaxFontScale('W'.repeat(80), 200, 17)).toBe(1);
    expect(climbNameMaxFontScale('', 200, 17)).toBe(Infinity);
  });
});
