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
  useTheme: () => ({ systemColors: {}, brandColors: {}, selection: {}, surfaces: { grouped: {} } }),
}));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../NavigationChevron', () => ({ NavigationChevron: () => null }));
vi.mock('../../InsetGroupedCell', () => ({ SEPARATOR_INSETS: {} }));
vi.mock('../../Card', () => ({ Card: () => null }));
// A row with a long press is a pressable: it must still be the one progress element.
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children, accessibilityRole, accessibilityLabel, accessibilityValue }: ViewProps) =>
    createElement(
      'div',
      {
        'data-accessible': 'true',
        role: accessibilityRole,
        'aria-label': accessibilityLabel,
        'data-value': accessibilityValue ? JSON.stringify(accessibilityValue) : undefined,
      },
      children,
    ),
}));
vi.mock('../ProgressTrack', () => ({ ProgressTrack: () => null }));
// The swipe and the hold menu have their own test (task-row-actions).
vi.mock('../TaskSwipeRow', () => ({ TaskSwipeRow: ({ children }: { children?: ReactNode }) => children }));
vi.mock('../../AppMenu', () => ({ AppMenu: ({ children }: { children?: ReactNode }) => children }));
vi.mock('../../../lib/haptics', () => ({ hapticLight: () => {} }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../ChromeIconButton', () => ({
  useChromeIconButtonSize: () => 44,
  ChromeIconButton: ({ accessibilityLabel }: { accessibilityLabel: string }) =>
    createElement('button', { 'aria-label': accessibilityLabel }),
}));

import { TaskPageView } from '../TaskPageView';
import { TaskRowView } from '../TaskRowView';
import type { TaskRecord } from '@boardsesh/long-tasks';

const record: TaskRecord = {
  id: 'video-post:1',
  kind: 'video-post',
  owner: 'climber',
  title: { namespace: 'common', key: 'posting' },
  progress: { type: 'units', done: 2, total: 3, unit: 'videos' },
  state: { is: 'running' },
  tier: { is: 'keeps-going', via: 'server' },
  origin: 'user',
  canStop: true,
  canPause: true,
  confirmStop: false,
  home: { path: '/you' },
  notifyOnDone: 'never',
  createdAt: 1,
  updatedAt: 1,
};
const actions = { pause: () => {}, stop: () => {} };
const value = () => JSON.parse(screen.getByRole('progressbar').getAttribute('data-value') ?? 'null');

afterEach(() => {
  cleanup();
  ctrl.fontScale = 1;
});

describe('a task row for a screen reader', () => {
  it.each([1, 2])('is one progressbar with its button outside it (font scale %s)', (fontScale) => {
    ctrl.fontScale = fontScale;
    render(<TaskRowView record={record} actions={actions} />);
    const bar = screen.getByRole('progressbar', { name: 'common:posting' });
    expect(bar.getAttribute('data-accessible')).toBe('true');
    expect(value()).toEqual({ min: 0, max: 100, now: 66, text: 'mobile.longTasks.status.count' });
    const button = screen.getByRole('button', { name: 'mobile.longTasks.actions.pause.posting' });
    expect(bar.contains(button)).toBe(false);
  });

  it('speaks the status line when there is no percent', () => {
    render(<TaskRowView record={{ ...record, progress: { type: 'unknown' } }} actions={{}} />);
    expect(value()).toEqual({ text: 'mobile.longTasks.status.working' });
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('a task page for a screen reader', () => {
  it('is one progressbar labelled by the headline', () => {
    render(<TaskPageView hero={null} record={record} />);
    const bar = screen.getByRole('progressbar', { name: 'common:posting' });
    expect(bar.getAttribute('data-accessible')).toBe('true');
    expect(value()).toEqual({ min: 0, max: 100, now: 66, text: 'mobile.longTasks.status.count' });
  });
});
