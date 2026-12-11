// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { AccessibilityState } from 'react-native';

// `disabled` keeps a row the same button while another action in its sheet
// runs: screen-reader focus stays on it, a press does nothing and shows
// nothing, and the row does not dim (PressableSurface's own `disabled` would).
const haptics = vi.hoisted(() => ({ hapticLight: vi.fn() }));
const surface = vi.hoisted(() => ({
  props: null as {
    disabled?: boolean;
    accessibilityState?: AccessibilityState;
    accessibilityLabel?: string;
    feedback?: string;
    android_ripple?: { color?: string } | null;
  } | null,
}));
vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, hairlineWidth: 1 },
}));
vi.mock('../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { separator: '#separator', tertiaryLabel: '#tertiary' } }),
}));
vi.mock('../../lib/haptics', () => haptics);
vi.mock('../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../Icon', () => ({ Icon: () => null }));
vi.mock('../PressableSurface', () => ({
  PressableSurface: (
    props: NonNullable<typeof surface.props> & { children?: ReactNode; onPress?: () => void; testID?: string },
  ) => {
    surface.props = props;
    return createElement('button', { onClick: props.onPress, 'data-testid': props.testID }, props.children);
  },
}));

import { ListRow } from '../ListRow';

beforeEach(() => {
  haptics.hapticLight.mockClear();
  surface.props = null;
});
afterEach(cleanup);

describe('ListRow disabled', () => {
  it('stays the same labelled button, ignores presses and does not dim', () => {
    const onPress = vi.fn();
    const { rerender } = render(createElement(ListRow, { title: 'Green', onPress, testID: 'row' }));
    const button = screen.getByTestId('row');

    rerender(createElement(ListRow, { title: 'Green', onPress, testID: 'row', disabled: true }));
    // The same element: React did not swap the button for a plain View.
    expect(screen.getByTestId('row')).toBe(button);
    expect(surface.props?.accessibilityLabel).toBe('Green');
    expect(surface.props?.accessibilityState).toEqual({ disabled: true });
    expect(surface.props?.disabled).toBeUndefined();
    // No press highlight on iOS and no ripple on Android while it is inert.
    expect(surface.props?.feedback).toBe('none');
    expect(surface.props?.android_ripple).toEqual({ color: 'transparent' });

    fireEvent.click(button);
    expect(onPress).not.toHaveBeenCalled();
    expect(haptics.hapticLight).not.toHaveBeenCalled();
  });

  it('adds disabled to the caller’s busy state', () => {
    render(
      createElement(ListRow, { title: 'Green', onPress: vi.fn(), disabled: true, accessibilityState: { busy: true } }),
    );
    expect(surface.props?.accessibilityState).toEqual({ busy: true, disabled: true });
  });

  it('presses as before when not disabled', () => {
    const onPress = vi.fn();
    render(createElement(ListRow, { title: 'Green', onPress, accessibilityState: { busy: false } }));
    fireEvent.click(screen.getByText('Green'));
    expect(onPress).toHaveBeenCalledOnce();
    expect(haptics.hapticLight).toHaveBeenCalledOnce();
    expect(surface.props?.accessibilityState).toEqual({ busy: false });
    expect(surface.props?.feedback).toBe('opacity');
    expect(surface.props?.android_ripple).toBeUndefined();
  });
});
