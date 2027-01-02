// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { cleanup, render } from '@testing-library/react';
import type { NativeStackNavigationOptions } from 'expo-router';
import { afterEach, expect, it, vi } from 'vitest';
import { flattenStyle } from '../../../../test/flatten-style';

// `centerContentAlign="start"`: a title view that stays beside the avatar instead of in the middle of the bar.
const bar = vi.hoisted(() => ({ width: 402, options: undefined as NativeStackNavigationOptions | undefined }));

vi.mock('react-native', () => ({
  Platform: { OS: 'ios', select: () => undefined },
  PlatformColor: (name: string) => name,
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  View: ({ children, style, pointerEvents }: { children?: ReactNode; style?: unknown; pointerEvents?: string }) =>
    createElement(
      'div',
      { 'data-style': JSON.stringify(flattenStyle(style)), 'data-touches': pointerEvents },
      children,
    ),
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
}));
vi.mock('expo-router', () => ({
  Stack: {
    Screen: ({ options }: { options: NativeStackNavigationOptions }) => {
      bar.options = options;
      return null;
    },
  },
}));
vi.mock('expo-router/react-navigation', () => ({
  useHeaderHeight: () => 116,
  useFrameSize: (selector: (frame: { width: number }) => number) => selector({ width: bar.width }),
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ left: 0, right: 0 }) }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../hooks/use-floating-header-controls', () => ({ useFloatingHeaderControls: () => true }));
vi.mock('../../../hooks/use-header-blur-effect', () => ({ useHeaderBlurEffect: () => undefined }));
vi.mock('../../../hooks/use-horizontal-safe-area', () => ({
  useHorizontalSafeArea: () => ({ left: 0, right: 0 }),
  HorizontalSafeAreaApplied: ({ children }: { children?: ReactNode }) => children,
}));

import { NativeRootHeader } from '../NativeRootHeader';
import type { NativeBarSide } from '../native-title-bound';

const HOME = { leading: { customSlots: 1 }, trailing: { nativeItems: 2 } };
const RAIL = { leading: {}, trailing: {} };
function slotAt(width: number, sides: { leading: NativeBarSide; trailing: NativeBarSide }, align?: 'center' | 'start') {
  bar.width = width;
  render(
    <NativeRootHeader
      centerContent={<button>Kilter Original</button>}
      centerItemSides={sides}
      centerContentAlign={align}
      onHeightChange={vi.fn()}
    />,
  );
  const title = bar.options?.headerTitle;
  const slot = render(<>{typeof title === 'function' ? title({ children: '' }) : null}</>).container.firstElementChild;
  return {
    touches: slot?.getAttribute('data-touches'),
    style: JSON.parse(slot?.getAttribute('data-style') ?? '{}') as Record<string, unknown>,
  };
}
afterEach(cleanup);

it.each([
  ['a phone', 402, HOME, 199],
  ['the narrowest phone', 320, HOME, 117],
  // Past the 280pt a centred title stops at, or the pill would start in the middle of the bar.
  ['an iPad', 820, HOME, 617],
  ['the iPhone Duo, whose items are on the rail', 540, RAIL, 484],
] as const)('takes all the room %s has and holds its content at the start', (_device, width, sides, room) => {
  const { style, touches } = slotAt(width, sides, 'start');
  expect(style).toMatchObject({ width: room, flexDirection: 'row', justifyContent: 'flex-start' });
  // Only the pill is for tapping, not the rest of the slot.
  expect(touches).toBe('box-none');
});

it('leaves the other titles as wide as their content, in the middle, up to 280pt', () => {
  const { style } = slotAt(820, HOME);
  expect(style).toMatchObject({ maxWidth: 280, alignItems: 'stretch', justifyContent: 'center' });
  expect(style).not.toHaveProperty('width');
});
