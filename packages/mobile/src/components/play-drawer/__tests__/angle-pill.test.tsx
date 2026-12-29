// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

const state = vi.hoisted(() => ({ pillStyle: {} as Record<string, unknown>, props: {} as Record<string, unknown> }));
const flatten = (style: unknown): Record<string, unknown> => Object.assign({}, ...[style].flat(4));

vi.mock('react-native', () => ({
  Platform: { OS: 'android', select: () => undefined },
  PlatformColor: (name: string) => name,
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  View: ({ children, style }: { children?: ReactNode; style?: unknown }) => {
    state.pillStyle = flatten(style);
    return createElement('div', null, children);
  },
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children, ...props }: { children?: ReactNode }) => {
    state.props = props;
    return createElement('button', null, children);
  },
}));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../drawer-action-bar/DrawerActionBar', () => ({ drawerActionBarStyles: { actionButtonPressed: {} } }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { separator: '#333', secondaryLabel: '#999' } }),
}));

import { AnglePill } from '../AnglePill';

describe('AnglePill on Android', () => {
  it.each([false, true])('draws the 32dp pill inside a 48dp target, without slop (compact: %s)', (compact) => {
    render(createElement(AnglePill, { angle: 40, onPress: vi.fn(), accessibilityLabel: 'Angle', compact }));
    const targetStyle = flatten((state.props.style as (press: { pressed: boolean }) => unknown)({ pressed: false }));
    expect(targetStyle).toMatchObject({ minWidth: 48, minHeight: 48 });
    expect(state.props).not.toHaveProperty('hitSlop');
    expect(state.pillStyle).toMatchObject({ height: 32 });
  });
});
