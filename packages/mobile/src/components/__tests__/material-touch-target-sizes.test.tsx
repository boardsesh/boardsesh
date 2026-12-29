// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

const state = vi.hoisted(() => ({ os: 'android' }));
type Size = { width?: number; height?: number; minWidth?: number; minHeight?: number; columnGap?: number };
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
  View: ({ children, style }: { children?: ReactNode; style?: unknown }) =>
    createElement('div', { 'data-gap': flatten(style).columnGap }, children),
}));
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
  return { StarRating, ActionButton, drawerActionBarStyles };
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
});
