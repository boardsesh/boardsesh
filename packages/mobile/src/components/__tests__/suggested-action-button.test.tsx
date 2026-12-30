// @vitest-environment jsdom
// The suggested answer: dashed, unfilled, and said as "suggested".
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { flattenStyle } from '../../../test/flatten-style';

const device = vi.hoisted(() => ({ os: 'ios' }));

vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return device.os;
    },
  },
  ActivityIndicator: () => createElement('progress'),
  Pressable: (props: {
    children?: ReactNode;
    onPress: () => void;
    disabled?: boolean;
    accessibilityRole?: string;
    accessibilityLabel?: string;
    style?: (state: { pressed: boolean }) => unknown;
  }) =>
    createElement(
      'button',
      {
        onClick: props.onPress,
        disabled: props.disabled,
        role: props.accessibilityRole,
        'aria-label': props.accessibilityLabel,
        'data-style': JSON.stringify(props.style?.({ pressed: false })),
        'data-pressed-style': JSON.stringify(props.style?.({ pressed: true })),
      },
      props.children,
    ),
  View: ({ children, style }: { children?: ReactNode; style?: unknown }) =>
    createElement('div', { 'data-testid': 'slot', 'data-style': JSON.stringify(style) }, children),
  StyleSheet: { create: <T,>(styles: T): T => styles },
  PlatformColor: (name: string) => name,
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../providers/theme-provider', () => ({
  useTheme: () => ({
    brandColors: { primary: 'accent' },
    radii: { button: 10 },
    m3: { onSurface: '#000000' },
  }),
}));
vi.mock('../../lib/haptics', () => ({ hapticLight: vi.fn(), hapticMedium: vi.fn(), hapticSelection: vi.fn() }));
vi.mock('../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../Icon', () => ({ Icon: () => null }));
import { SuggestedActionButton } from '../SuggestedActionButton';
import { borderRadius, opacity } from '../../theme/tokens';

const styleOf = (attribute: 'data-style' | 'data-pressed-style' = 'data-style') =>
  flattenStyle(JSON.parse(screen.getByRole('button').getAttribute(attribute) ?? 'null'));

beforeEach(() => {
  device.os = 'ios';
});
afterEach(cleanup);

describe('SuggestedActionButton', () => {
  it('has a dashed outline in the accent colour and no fill', () => {
    render(createElement(SuggestedActionButton, { title: 'Send', onPress: vi.fn(), style: { height: 48 } }));
    const style = styleOf();
    expect(style).toMatchObject({ borderStyle: 'dashed', borderWidth: 2, borderColor: 'accent' });
    expect(style.backgroundColor).toBeUndefined();
    // On the box around it, so the outline and the padding take nothing from the button beside it.
    expect(JSON.parse(screen.getByTestId('slot').getAttribute('data-style') ?? '')).toEqual({ height: 48 });
  });

  it.each([
    ['ios', 10],
    ['android', borderRadius.full],
    ['web', borderRadius.full],
  ])('takes the corner of the %s button beside it', (os, corner) => {
    device.os = os;
    render(createElement(SuggestedActionButton, { title: 'Send', onPress: vi.fn() }));
    expect(styleOf().borderRadius).toBe(corner);
  });

  it.each([
    [undefined, 'Send, mobile.bottomActionBar.suggested'],
    ['Log as a send', 'Log as a send, mobile.bottomActionBar.suggested'],
  ])('says it is suggested', (accessibilityLabel, spoken) => {
    render(createElement(SuggestedActionButton, { title: 'Send', onPress: vi.fn(), accessibilityLabel }));
    expect(screen.getByRole('button', { name: spoken })).toBeTruthy();
  });

  it.each([
    ['ios', opacity.subtle],
    ['web', opacity.subtle],
    // Android shows its ripple instead.
    ['android', undefined],
  ])('dims under a press on %s', (os, pressed) => {
    device.os = os;
    render(createElement(SuggestedActionButton, { title: 'Send', onPress: vi.fn() }));
    expect(styleOf().opacity).toBeUndefined();
    expect(styleOf('data-pressed-style').opacity).toBe(pressed);
  });

  it('dims when disabled, but not while it loads', () => {
    const { rerender } = render(
      createElement(SuggestedActionButton, { title: 'Send', onPress: vi.fn(), disabled: true }),
    );
    expect(styleOf().opacity).toBe(opacity.disabled);
    rerender(createElement(SuggestedActionButton, { title: 'Send', onPress: vi.fn(), disabled: true, loading: true }));
    expect(styleOf().opacity).toBeUndefined();
  });

  it('confirms on a tap, but not while it loads', () => {
    const onPress = vi.fn();
    const { rerender } = render(createElement(SuggestedActionButton, { title: 'Send', onPress }));
    fireEvent.click(screen.getByRole('button'));
    expect(onPress).toHaveBeenCalledTimes(1);
    rerender(createElement(SuggestedActionButton, { title: 'Send', onPress, loading: true }));
    fireEvent.click(screen.getByRole('button'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
