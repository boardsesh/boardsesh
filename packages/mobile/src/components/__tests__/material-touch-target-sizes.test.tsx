// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

const state = vi.hoisted(() => ({ os: 'android' }));
type Size = {
  width?: number;
  height?: number;
  minWidth?: number;
  minHeight?: number;
  columnGap?: number;
  top?: number;
  backgroundColor?: string;
};
const flatten = (style: unknown): Size => Object.assign({}, ...[style].flat(4).filter(Boolean)) as Size;

vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return state.os;
    },
    select: () => undefined,
  },
  PlatformColor: (name: string) => name,
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  View: ({ children, style }: { children?: ReactNode; style?: unknown }) => {
    const { columnGap, minHeight, top, backgroundColor } = flatten(style);
    return createElement(
      'div',
      { 'data-gap': columnGap, 'data-min-height': minHeight, 'data-inset': top, 'data-fill': backgroundColor },
      children,
    );
  },
}));
vi.mock('../Text', () => ({ Text: () => null }));
vi.mock('../GlassSurface', () => ({ GlassSurface: () => null }));
vi.mock('../Icon', () => ({ Icon: () => null }));
vi.mock('../ActivityIndicator', () => ({ ActivityIndicator: () => null }));
vi.mock('../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../theme/variants', () => ({ useVariantValue: (values: { material: string }) => values.material }));
vi.mock('../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { secondaryLabel: '#999' }, brandColors: { warning: '#fb0' } }),
}));
vi.mock('../PressableSurface', () => ({
  PressableSurface: ({ children, style }: { children?: ReactNode; style?: unknown }) => {
    const size = flatten(typeof style === 'function' ? style({ pressed: false }) : style);
    return createElement(
      'button',
      { 'data-width': size.width ?? size.minWidth, 'data-height': size.height ?? size.minHeight },
      children,
    );
  },
}));

afterEach(cleanup);

async function loadOn(os: string) {
  state.os = os;
  vi.resetModules();
  const { StarRating } = await import('../StarRating');
  const { ActionButton, drawerActionBarStyles } = await import('../drawer-action-bar/DrawerActionBar');
  const { GradeChip } = await import('../grade/GradeChip');
  const railMetrics = await import('../grade/grade-rail-metrics');
  return { StarRating, ActionButton, drawerActionBarStyles, GradeChip, railMetrics };
}

describe('touch targets by platform', () => {
  it.each([
    { os: 'android', size: 48, gap: 0 },
    { os: 'ios', size: 44, gap: 4 },
  ])('draws $size stars on $os, five across in at most 240', async ({ os, size, gap }) => {
    const { StarRating } = await loadOn(os);
    const { container } = render(createElement(StarRating, { value: 3, onChange: vi.fn() }));
    const stars = Array.from(container.querySelectorAll('button'));
    expect(stars).toHaveLength(5);
    expect(stars.every((star) => star.getAttribute('data-width') === String(size))).toBe(true);
    expect(stars.every((star) => star.getAttribute('data-height') === String(size))).toBe(true);
    expect(container.querySelector('[data-gap]')?.getAttribute('data-gap')).toBe(String(gap));
    // The tick sheet's control column on a 360dp phone.
    expect(5 * size + 4 * gap).toBeLessThanOrEqual(240);
  });

  it.each([
    { os: 'android', size: 48 },
    { os: 'ios', size: 44 },
  ])('draws $size player buttons on $os, 52 apart', async ({ os, size }) => {
    const { ActionButton, drawerActionBarStyles } = await loadOn(os);
    const { container } = render(
      createElement(ActionButton, { iconName: 'share', size: 'sm', onPress: vi.fn(), accessibilityLabel: 'Share' }),
    );
    const button = container.querySelector('button');
    expect(button?.getAttribute('data-width')).toBe(String(size));
    expect(button?.getAttribute('data-height')).toBe(String(size));
    expect(size + drawerActionBarStyles.rowSecondary.gap).toBe(52);
  });

  it('keeps the active fill and the badge box at 44 inside the Android target', async () => {
    const { ActionButton } = await loadOn('android');
    const { container } = render(
      createElement(ActionButton, {
        iconName: 'mirror',
        size: 'sm',
        active: true,
        activeColor: '#112233',
        badge: createElement('i'),
        onPress: vi.fn(),
        accessibilityLabel: 'Mirror',
      }),
    );
    expect(container.querySelector('[data-fill="#11223320"]')?.getAttribute('data-inset')).toBe('2');
    expect(container.querySelector('i')?.parentElement?.getAttribute('data-inset')).toBe('2');
  });

  it.each([
    { os: 'android', target: 48, padding: 2 },
    { os: 'ios', target: 44, padding: 4 },
  ])('draws a 44 chip in a $target target on $os, in a 52 rail', async ({ os, target, padding }) => {
    const { GradeChip, railMetrics } = await loadOn(os);
    const { container } = render(createElement(GradeChip, { label: 'V5', onPress: vi.fn(), accessibilityLabel: 'V5' }));
    expect(container.querySelector('button')?.getAttribute('data-height')).toBe(String(target));
    // The label's box, inside the 1pt border at the top and bottom.
    expect(container.querySelector('[data-min-height]')?.getAttribute('data-min-height')).toBe('42');
    expect(railMetrics.GRADE_RAIL_VERTICAL_PADDING).toBe(padding);
    expect(target + 2 * padding).toBe(railMetrics.GRADE_RAIL_HEIGHT);
  });
});
