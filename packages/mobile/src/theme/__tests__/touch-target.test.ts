import { afterEach, describe, expect, it, vi } from 'vitest';

const platform = vi.hoisted(() => ({ os: 'android' }));

vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return platform.os;
    },
    select: () => undefined,
  },
  PlatformColor: (name: string) => name,
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
}));

afterEach(() => vi.resetModules());

async function loadSizes(os: string) {
  platform.os = os;
  vi.resetModules();
  const { MIN_TOUCH_TARGET } = await import('../touch-target');
  const moreButton = await import('../../components/climb-row-more-button');
  const { CLIMB_ROW_MIN_HEIGHT } = await import('../../components/climb-row-layout');
  return { MIN_TOUCH_TARGET, CLIMB_ROW_MIN_HEIGHT, ...moreButton };
}

describe('touch target floor', () => {
  it.each([
    { os: 'android', size: 48 },
    { os: 'ios', size: 44 },
    { os: 'web', size: 44 },
  ])('is $size on $os, for the climb row and its ⋮ too', async ({ os, size }) => {
    const sizes = await loadSizes(os);
    expect(sizes.MIN_TOUCH_TARGET).toBe(size);
    expect(sizes.MORE_BUTTON_SIZE).toBe(size);
    expect(sizes.CLIMB_ROW_MIN_HEIGHT).toBe(size);
  });

  it.each(['android', 'ios'])('keeps the ⋮ glyph on the 16pt margin on %s', async (os) => {
    const sizes = await loadSizes(os);
    const glyphInset = (sizes.MORE_BUTTON_SIZE - sizes.MORE_BUTTON_GLYPH_SIZE) / 2;
    expect(16 + glyphInset - sizes.MORE_BUTTON_GUTTER_PULL).toBe(16);
    // The target may use the gutter but must not leave the row.
    expect(sizes.MORE_BUTTON_GUTTER_PULL).toBeLessThanOrEqual(16);
  });
});
