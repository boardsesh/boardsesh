// @vitest-environment jsdom
// A task row and a task page are each one progress element, and the row's button is another.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

type ViewProps = {
  children?: ReactNode;
  accessible?: boolean;
  accessibilityRole?: string;
  accessibilityLabel?: string;
  accessibilityValue?: unknown;
};

const ctrl = vi.hoisted(() => ({ fontScale: 1 }));

vi.mock('react-native', () => {
  const View = ({ children, accessible, accessibilityRole, accessibilityLabel, accessibilityValue }: ViewProps) =>
    createElement(
      'div',
      {
        'data-accessible': accessible ? 'true' : undefined,
        role: accessibilityRole,
        'aria-label': accessibilityLabel,
        'data-value': accessibilityValue ? JSON.stringify(accessibilityValue) : undefined,
      },
      children,
    );
  return {
    View,
    ScrollView: View,
    Platform: { OS: 'ios' },
    PlatformColor: (name: string) => name,
    DynamicColorIOS: (appearances: { light: string }) => appearances.light,
    StyleSheet: { create: <T,>(styles: T): T => styles, hairlineWidth: 0.5 },
    useWindowDimensions: () => ({ width: 390, height: 844, fontScale: ctrl.fontScale }),
  };
});
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: {}, selection: {} }),
}));
vi.mock('../../Card', () => ({
  Card: ({ children }: { children?: ReactNode }) => createElement('section', null, children),
}));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../NavigationChevron', () => ({ NavigationChevron: () => null }));
vi.mock('../../PressableSurface', () => ({ PressableSurface: () => null }));
vi.mock('../ProgressTrack', () => ({ ProgressTrack: () => null }));
vi.mock('../../ChromeIconButton', () => ({
  useChromeIconButtonSize: () => 44,
  ChromeIconButton: ({ accessibilityLabel }: { accessibilityLabel: string }) =>
    createElement('button', { 'aria-label': accessibilityLabel }),
}));

import { TaskPage } from '../TaskPage';
import { TaskRow } from '../TaskRow';

const action = { kind: 'pause' as const, label: 'Pause posting', onPress: () => {} };
const value = () => JSON.parse(screen.getByRole('progressbar').getAttribute('data-value') ?? 'null');

afterEach(() => {
  cleanup();
  ctrl.fontScale = 1;
});

describe('TaskRow accessibility', () => {
  it.each([1, 2])('is one progressbar with its button outside it (font scale %s)', (fontScale) => {
    ctrl.fontScale = fontScale;
    render(<TaskRow title="Posting 3 videos" status="2 of 3" state="running" progress={0.6} action={action} />);
    const bar = screen.getByRole('progressbar', { name: 'Posting 3 videos' });
    expect(bar.getAttribute('data-accessible')).toBe('true');
    expect(value()).toEqual({ min: 0, max: 100, now: 60, text: '2 of 3' });
    const button = screen.getByRole('button', { name: 'Pause posting' });
    expect(bar.contains(button)).toBe(false);
  });

  it('speaks the status line when there is no percent', () => {
    render(<TaskRow title="Finding holds" status="3 ahead of you" state="queued" progress={null} />);
    expect(value()).toEqual({ text: '3 ahead of you' });
  });
});

describe('TaskPage accessibility', () => {
  it('is one progressbar labelled by the headline', () => {
    render(
      <TaskPage
        hero={null}
        headline="Posting 3 videos"
        state="running"
        progress={0.6}
        number="2 of 3"
        sentence="Go."
      />,
    );
    const bar = screen.getByRole('progressbar', { name: 'Posting 3 videos' });
    expect(bar.getAttribute('data-accessible')).toBe('true');
    expect(value()).toEqual({ min: 0, max: 100, now: 60, text: '2 of 3' });
  });
});
