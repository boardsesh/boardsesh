// @vitest-environment jsdom
import { act, render } from '@testing-library/react';
import { createElement, type ReactNode, type Ref } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionSummary } from '@boardsesh/shared-schema';

const RECAP_TOP = 900;
const native = vi.hoisted(() => ({
  os: 'ios',
  scrollTo: vi.fn(),
  scrollToEnd: vi.fn(),
  keyboardListeners: new Map<string, (event: unknown) => void>(),
}));

type ChildrenProps = { children?: ReactNode };
type LayoutProps = ChildrenProps & { onLayout?: (event: unknown) => void };

vi.mock('react-native', async () => {
  const { useEffect, useImperativeHandle } = await import('react');
  return {
    Platform: {
      get OS() {
        return native.os;
      },
    },
    PlatformColor: (name: string) => name,
    DynamicColorIOS: (appearances: { light: string }) => appearances.light,
    Keyboard: {
      addListener: (name: string, listener: (event: unknown) => void) => {
        native.keyboardListeners.set(name, listener);
        return { remove: () => native.keyboardListeners.delete(name) };
      },
    },
    View: ({ children, onLayout }: LayoutProps) => {
      useEffect(() => onLayout?.({ nativeEvent: { layout: { y: RECAP_TOP } } }), [onLayout]);
      return createElement('div', null, children);
    },
    ScrollView: ({ children, ref }: ChildrenProps & { ref?: Ref<unknown> }) => {
      useImperativeHandle(ref, () => ({ scrollTo: native.scrollTo, scrollToEnd: native.scrollToEnd }));
      return createElement('div', null, children);
    },
    StyleSheet: { create: (styles: unknown) => styles },
  };
});
vi.mock('react-native-reanimated', () => ({
  default: { View: ({ children }: ChildrenProps) => createElement('div', null, children) },
  runOnJS: (callback: unknown) => callback,
  useAnimatedStyle: () => ({}),
  useSharedValue: (value: unknown) => ({ value }),
  withDelay: (_delay: number, value: unknown) => value,
  withSpring: (value: unknown) => value,
  withTiming: (value: unknown) => value,
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../theme/animations', () => ({ springs: {}, timing: {} }));
vi.mock('../../Avatar', () => ({ Avatar: () => null }));
vi.mock('../../Card', () => ({ Card: ({ children }: ChildrenProps) => createElement('div', null, children) }));
vi.mock('../../SectionHeader', () => ({ SectionHeader: ({ title }: { title: string }) => title }));
vi.mock('../../Separator', () => ({ Separator: () => null }));
vi.mock('../../Text', () => ({ Text: ({ children }: ChildrenProps) => createElement('span', null, children) }));
vi.mock('../../you/YouCharts', () => ({ StackedBarChart: () => 'chart' }));
vi.mock('../../you/profile-chart-colors', () => ({
  buildSessionGradeBars: () => [{}],
  gradeBadgeColor: () => '#000',
}));
vi.mock('../session-stat-tile-views', () => ({ StatTile: ({ label }: { label: string }) => label }));
vi.mock('../workout/WorkoutSummarySection', () => ({ WorkoutSummarySection: () => 'workout-rows' }));
vi.mock('../workout/WorkoutSyncingNote', () => ({ WorkoutSyncingNote: () => 'syncing' }));
vi.mock('../workout/workout-summary-format', () => ({ workoutFeatured: () => ({ value: 1, label: 'featured' }) }));

import { SessionSummaryView, type SessionSummaryViewProps } from '../SessionSummaryView';

const summary = {
  sessionId: 'session-1',
  totalSends: 3,
  totalFlashes: 1,
  totalAttempts: 5,
  participants: [],
  gradeDistribution: [],
  hardestClimb: null,
  goal: null,
} as unknown as SessionSummary;

let focusRecapEditor: () => void = () => {};

function renderSummary(overrides: Partial<SessionSummaryViewProps> = {}) {
  return render(
    <SessionSummaryView
      summary={summary}
      formatGrade={(grade) => grade ?? null}
      sessionWhen="today"
      offlineNudge="offer"
      integrationActions="integrations"
      renderRecap={(onEditorFocus) => {
        focusRecapEditor = onEditorFocus;
        return 'recap';
      }}
      {...overrides}
    />,
  );
}

function expectInOrder(text: string, parts: string[]) {
  const positions = parts.map((part) => text.indexOf(part));
  expect(positions).not.toContain(-1);
  expect(positions).toEqual([...positions].sort((left, right) => left - right));
}

describe('SessionSummaryView', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    native.os = 'ios';
    native.scrollTo.mockClear();
    native.scrollToEnd.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the stats, grades and recap before the offer', () => {
    const { container } = renderSummary();
    expectInOrder(container.textContent ?? '', [
      'summary.sends',
      'summary.flashes',
      'summary.attempts',
      'chart',
      'recap',
      'offer',
      'integrations',
    ]);
    expect(container.textContent?.split('offer')).toHaveLength(2);
  });

  it('keeps the offer below the recap after a workout too', () => {
    const { container } = renderSummary({ workout: {} as SessionSummaryViewProps['workout'] });
    expectInOrder(container.textContent ?? '', ['workout-rows', 'summary.sends', 'chart', 'recap', 'offer']);
    expect(container.textContent?.split('offer')).toHaveLength(2);
  });

  it('scrolls to the recap editor on focus, clear of the floating iOS header', () => {
    renderSummary();
    focusRecapEditor();
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(native.scrollTo).toHaveBeenCalledWith({ y: RECAP_TOP - 64, animated: true });
    expect(native.scrollToEnd).not.toHaveBeenCalled();
  });

  it('scrolls to the recap editor, not the offer under it, when the Android keyboard opens', () => {
    native.os = 'android';
    renderSummary();
    act(() => native.keyboardListeners.get('keyboardDidShow')?.({ endCoordinates: { height: 300 } }));
    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(native.scrollTo).toHaveBeenCalledWith({ y: RECAP_TOP - 16, animated: true });
    expect(native.scrollToEnd).not.toHaveBeenCalled();
  });
});
