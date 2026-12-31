// @vitest-environment jsdom
// RadioGroup on iOS: rows with a checkmark. A SwiftUI inline Picker used to draw this, which is a
// wheel outside a Form, so the first option looked chosen before anything was.
import { createElement, type ReactNode } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const haptic = vi.hoisted(() => vi.fn());

vi.mock('react-native', async () => {
  const { flattenStyle } = await import('../../../test/flatten-style');
  return {
    Platform: { OS: 'ios' },
    PlatformColor: (name: string) => name,
    DynamicColorIOS: (appearances: { light: string }) => appearances.light,
    StyleSheet: { create: <T,>(styles: T): T => styles, hairlineWidth: 0.5 },
    View: ({ children, style, accessibilityRole }: Record<string, unknown> & { children?: ReactNode }) =>
      createElement(
        'div',
        { role: accessibilityRole as string | undefined, 'data-style': JSON.stringify(flattenStyle(style)) },
        children,
      ),
  };
});
vi.mock('../../lib/haptics', () => ({ hapticSelection: haptic }));
vi.mock('../Card', () => ({
  Card: ({ children }: { children?: ReactNode }) => createElement('section', null, children),
}));
vi.mock('../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../Icon', () => ({ Icon: ({ name }: { name: string }) => createElement('i', { 'data-icon': name }) }));
vi.mock('../PressableSurface', () => ({
  PressableSurface: ({
    children,
    onPress,
    disabled,
    accessibilityRole,
    accessibilityLabel,
    accessibilityState,
  }: {
    children?: ReactNode;
    onPress: () => void;
    disabled?: boolean;
    accessibilityRole?: string;
    accessibilityLabel?: string;
    accessibilityState?: { checked?: boolean };
  }) =>
    createElement(
      'button',
      {
        role: accessibilityRole,
        'aria-label': accessibilityLabel,
        'aria-checked': String(accessibilityState?.checked),
        disabled,
        onClick: onPress,
      },
      children,
    ),
}));
vi.mock('../../providers/theme-provider', () => ({
  useTheme: () => ({
    systemColors: { separator: 'separator', tertiaryLabel: 'tertiary' },
    selection: { fill: 'fill', text: 'text', checkmark: 'accent' },
  }),
}));

import { RadioGroup } from '../RadioGroup.ios';
import type { RadioOption } from '../RadioGroup.types';

const REASONS: RadioOption<string>[] = [
  { value: 'wrong-climb', label: 'Not this climb' },
  { value: 'privacy', label: 'I am in it', description: 'And I did not agree to that' },
  { value: 'other', label: 'Something else', disabled: true },
];

/** The options whose checkmark a climber can see. */
const checkmarks = () =>
  screen
    .getAllByRole('radio')
    .filter((row) => {
      const slot = row.querySelector('[data-icon="check.small"]')?.parentElement;
      return !slot?.getAttribute('data-style')?.includes('"opacity":0');
    })
    .map((row) => row.getAttribute('aria-label'));

const checked = () =>
  screen
    .getAllByRole('radio')
    .filter((row) => row.getAttribute('aria-checked') === 'true')
    .map((row) => row.getAttribute('aria-label'));

afterEach(() => {
  cleanup();
  haptic.mockClear();
});

describe('RadioGroup (iOS)', () => {
  it('shows every option and marks none until one is chosen', () => {
    render(<RadioGroup options={REASONS} value={null} onChange={vi.fn()} />);
    expect(screen.getByRole('radiogroup')).toBeTruthy();
    expect(screen.getAllByRole('radio')).toHaveLength(3);
    expect(checkmarks()).toEqual([]);
    expect(checked()).toEqual([]);
  });

  it('marks the chosen option, on screen and for VoiceOver', () => {
    render(<RadioGroup options={REASONS} value="wrong-climb" onChange={vi.fn()} />);
    expect(checkmarks()).toEqual(['Not this climb']);
    expect(checked()).toEqual(['Not this climb']);
  });

  it('chooses the first option with one tap', () => {
    const onChange = vi.fn();
    render(<RadioGroup options={REASONS} value={null} onChange={onChange} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Not this climb' }));
    expect(onChange.mock.calls).toEqual([['wrong-climb']]);
    expect(haptic).toHaveBeenCalledTimes(1);
  });

  it('shows and speaks what an option means', () => {
    render(<RadioGroup options={REASONS} value={null} onChange={vi.fn()} />);
    expect(screen.getByText('And I did not agree to that')).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'I am in it, And I did not agree to that' })).toBeTruthy();
  });

  it('speaks words where the label has none', () => {
    const size = {
      value: 'size',
      label: '10×12',
      spokenLabel: '10 by 12',
      description: 'Climbers see 10×12',
      spokenDescription: 'Climbers see 10 by 12',
    };
    render(<RadioGroup options={[size]} value="size" onChange={vi.fn()} />);
    expect(screen.getByText('10×12')).toBeTruthy();
    expect(screen.getByRole('radio', { name: '10 by 12, Climbers see 10 by 12' })).toBeTruthy();
  });

  it('leaves an option that is off alone', () => {
    const onChange = vi.fn();
    render(<RadioGroup options={REASONS} value={null} onChange={onChange} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Something else' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(haptic).not.toHaveBeenCalled();
  });
});
