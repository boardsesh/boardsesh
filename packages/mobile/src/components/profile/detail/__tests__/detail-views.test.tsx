// @vitest-environment jsdom
// The four detail screens' views (#8682) rendered from fixtures built by the real
// `buildProfileSummary`: the headline, the rows a screen reader gets, and which sections appear.
// react-native and the list are stand-ins that keep what the views set (labels, text, props).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render } from '@testing-library/react';
import i18next from 'i18next';
import { createElement, useEffect, useState, type ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const list = vi.hoisted(() => ({ last: null as null | { numColumns?: number; count: number } }));

type ViewProps = {
  children?: ReactNode;
  accessibilityLabel?: string;
  testID?: string;
  onLayout?: (event: { nativeEvent: { layout: { width: number } } }) => void;
};

vi.mock('react-native', () => {
  const View = ({ children, accessibilityLabel, testID, onLayout }: ViewProps) => {
    useEffect(() => onLayout?.({ nativeEvent: { layout: { width: 390 } } }), [onLayout]);
    return createElement('div', { 'aria-label': accessibilityLabel, 'data-testid': testID }, children);
  };
  return {
    View,
    ScrollView: View,
    RefreshControl: () => null,
    PlatformColor: (name: string) => name,
    DynamicColorIOS: (colors: { dark: string }) => colors.dark,
    PixelRatio: { get: () => 3, getFontScale: () => 1, roundToNearestPixel: (value: number) => value },
    StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
    // A real hook, as React Native's is: a conditional call changes the hook order.
    useWindowDimensions: () => useState({ fontScale: 1, width: 390 })[0],
    Platform: { OS: 'ios', select: (choices: { ios?: unknown }) => choices.ios },
  };
});
vi.mock('@shopify/flash-list', () => ({
  FlashList: ({
    data,
    renderItem,
    ListHeaderComponent,
    numColumns,
  }: {
    data: readonly unknown[];
    renderItem: (info: { item: unknown; index: number }) => ReactNode;
    ListHeaderComponent?: ReactNode;
    numColumns?: number;
  }) => {
    list.last = { numColumns, count: data.length };
    return createElement(
      'div',
      null,
      ListHeaderComponent,
      data.map((item, index) => createElement('div', { key: index }, renderItem({ item, index }))),
    );
  },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options: Record<string, unknown> = {}) => i18next.t(key, options),
    i18n: { language: 'en-US' },
  }),
}));
vi.mock('../../../../providers/theme-provider', () => {
  const colors = new Proxy({}, { get: (_target, key) => (key === 'plain' ? { card: '#111' } : '#777') });
  return { useTheme: () => ({ systemColors: colors, brandColors: colors, surfaces: colors }) };
});
vi.mock('../../../../hooks/use-grade-format', () => ({
  useGradeFormat: () => ({ formatGradeByDifficultyId: (difficulty: number) => `V${difficulty - 14}` }),
}));
vi.mock('../../../Text', () => ({
  Text: ({ children, accessibilityLabel }: ViewProps) =>
    createElement('span', { 'aria-label': accessibilityLabel }, children),
}));
vi.mock('../../../PressableSurface', () => ({
  PressableSurface: ({ children, accessibilityLabel }: ViewProps) =>
    createElement('button', { 'aria-label': accessibilityLabel }, children),
}));
vi.mock('../../../Icon', () => ({ Icon: () => null }));
vi.mock('../../../ShelfHeader', () => ({
  SHELF_SECTION_GAP: 28,
  ShelfHeader: ({ title }: { title: string }) => createElement('h2', null, title),
}));
vi.mock('../../../EmptyState', () => ({
  EmptyState: ({ title }: { title: string }) => createElement('p', { 'data-testid': 'empty' }, title),
}));
vi.mock('../../../ClimbListThumbnail', () => ({ ClimbListThumbnail: () => null }));
vi.mock('../../ProfileGradePill', () => ({
  ProfileGradePill: ({ grade }: { grade: string }) => createElement('i', null, grade),
}));

import {
  EMPTY,
  ESTABLISHED,
  ESTABLISHED_YEAR,
  GAPPED,
  MULTI_BOARD,
  TYPICAL,
} from '../../../../dev/fixtures/profile-summary-data';
import { PROFILE_STORY_TODAY } from '../../../../dev/fixtures/profile-summary-facts';
import { GradePyramid } from '../../GradePyramid';
import { ClimbingDaysDetailView } from '../ClimbingDaysDetailView';
import { GradesDetailView } from '../GradesDetailView';
import { MonthsDetailView } from '../MonthsDetailView';
import { ProfileDetailView } from '../ProfileDetailView';
import { TopSendsDetailView } from '../TopSendsDetailView';

const LOCALES = join(__dirname, '..', '..', '..', '..', '..', '..', 'shared', 'i18n', 'locales');

beforeAll(async () => {
  const resources = { 'en-US': { you: JSON.parse(readFileSync(join(LOCALES, 'en-US', 'you.json'), 'utf8')) } };
  await i18next.init({ lng: 'en-US', resources, ns: ['you'], defaultNS: 'you', interpolation: { escapeValue: false } });
});
afterEach(() => {
  cleanup();
  list.last = null;
});

const labels = (container: HTMLElement) =>
  [...container.querySelectorAll('[aria-label]')].map((node) => node.getAttribute('aria-label') ?? '');
const text = (container: HTMLElement) => container.textContent ?? '';
const noop = () => {};

describe('Grades', () => {
  it('says where the volume sits and reads each row as grade, sends and flashes', () => {
    const { container } = render(<GradesDetailView summary={ESTABLISHED.summary} perspective="self" bottomInset={0} />);
    expect(text(container)).toMatch(/Most of your sends are V\d+ and V\d+/);
    const rows = labels(container).filter((label) => /^V\d+, \d+ sends?/.test(label));
    // Every grade of the scope, not a shortlist.
    expect(rows).toHaveLength(ESTABLISHED.summary.gradePyramid.length);
    expect(rows.some((label) => /, \d+ sends?, \d+ flash(es)?$/.test(label))).toBe(true);
    expect(text(container)).toContain('Outlined part of a bar: flashes');
  });

  it('breaks down by board only with sends on more than one board family', () => {
    const single = render(<GradesDetailView summary={ESTABLISHED.summary} perspective="self" bottomInset={0} />);
    expect(text(single.container)).not.toContain('Tension');
    single.unmount();
    const multi = render(<GradesDetailView summary={MULTI_BOARD.summary} perspective="self" bottomInset={0} />);
    expect(text(multi.container)).toContain('Kilter');
    expect(text(multi.container)).toContain('Tension');
  });

  it('shows the angles section only with more than one angle', () => {
    const summary = { ...ESTABLISHED.summary };
    expect(summary.angles.length).toBeLessThanOrEqual(1);
    const one = render(<GradesDetailView summary={summary} perspective="self" bottomInset={0} />);
    expect(text(one.container)).not.toContain('Sends by wall angle');
    one.unmount();
    const angles = [
      { angle: 40, sends: 9, ticks: 12 },
      { angle: 45, sends: 3, ticks: 3 },
    ];
    const two = render(<GradesDetailView summary={{ ...summary, angles }} perspective="self" bottomInset={0} />);
    expect(text(two.container)).toContain('Sends by wall angle');
    expect(labels(two.container)).toContain('40 degrees, 9 sends');
  });

  it("names the climber in the third person on someone else's profile", () => {
    const { container } = render(
      <GradesDetailView summary={ESTABLISHED.summary} perspective="other" name="Priya" bottomInset={0} />,
    );
    expect(text(container)).toMatch(/Most of Priya's sends are/);
  });
});

describe('GradePyramid', () => {
  const bars = [
    { label: 'V5', difficulty: 19, sends: 2, flashes: 1 },
    { label: 'V4', difficulty: 18, sends: 5, flashes: 0 },
  ];

  it("reads the card's rows as grade and sends only, whatever the flashes", () => {
    const { container } = render(<GradePyramid bars={bars} />);
    expect(labels(container)).toEqual(['V5, 2 sends', 'V4, 5 sends']);
  });

  it('keeps the same hooks when one pyramid switches to the flash view', () => {
    // A hook read only with flashes on would change the hook order mid-life and throw.
    const { container, rerender } = render(<GradePyramid bars={bars} />);
    rerender(<GradePyramid bars={bars} showFlashes />);
    expect(labels(container)).toEqual(['V5, 2 sends, 1 flash', 'V4, 5 sends']);
  });
});

describe('Climbing days', () => {
  it('leads with weeks climbed and counts days, never a streak', () => {
    const { container } = render(
      <ClimbingDaysDetailView summary={ESTABLISHED.summary} today={PROFILE_STORY_TODAY} bottomInset={0} />,
    );
    expect(text(container)).toMatch(/Climbed \d+ of the last 12 weeks/);
    expect(text(container).toLowerCase()).not.toContain('streak');
    // One bar per week, each readable on its own, and one calendar for the month.
    expect(labels(container).filter((label) => label.startsWith('Week of '))).toHaveLength(12);
    expect(list.last?.count).toBe(1);
  });

  it('draws a calendar per month of the year for a year scope, newest first', () => {
    const { container } = render(
      <ClimbingDaysDetailView summary={ESTABLISHED_YEAR.summary} today={PROFILE_STORY_TODAY} bottomInset={0} />,
    );
    const withDays = ESTABLISHED_YEAR.summary.monthSeries.filter((entry) => entry.climbingDays.length > 0);
    expect(list.last?.count).toBe(withDays.length);
    expect(withDays.length).toBeGreaterThan(1);
    expect(text(container).indexOf('December 2026')).toBeLessThan(text(container).indexOf('November 2026'));
  });
});

describe('Month by month', () => {
  it('lists every month first to last, newest first, with the gap as empty rows', () => {
    const { container } = render(<MonthsDetailView summary={GAPPED.summary} bottomInset={0} />);
    // April 2025 to November 2026 is 20 months; 2 have ticks.
    expect(list.last?.count).toBe(20);
    const rows = labels(container).filter((label) => /^[A-Z][a-z]+ \d{4}: /.test(label));
    expect(rows[0]).toMatch(/^November 2026: 8 sends, 2 days$/);
    expect(rows.filter((label) => label.endsWith('nothing logged'))).toHaveLength(18);
  });

  it('opens a month only where a logbook exists', () => {
    const own = render(<MonthsDetailView summary={TYPICAL.summary} onOpenMonth={noop} bottomInset={0} />);
    expect(own.container.querySelectorAll('button')).toHaveLength(1);
    own.unmount();
    const other = render(<MonthsDetailView summary={TYPICAL.summary} bottomInset={0} />);
    expect(other.container.querySelectorAll('button')).toHaveLength(0);
  });
});

describe('Top sends', () => {
  it('shows every top send in two columns', () => {
    const { container } = render(
      <TopSendsDetailView
        summary={ESTABLISHED.summary}
        items={ESTABLISHED.topSends}
        perspective="self"
        onOpen={noop}
        bottomInset={0}
      />,
    );
    expect(list.last).toEqual({ numColumns: 2, count: ESTABLISHED.topSends.length });
    expect(ESTABLISHED.topSends.length).toBeLessThanOrEqual(12);
    expect(text(container)).toContain(`Your ${ESTABLISHED.topSends.length} top sends`);
    expect(container.querySelectorAll('button')).toHaveLength(ESTABLISHED.topSends.length);
  });
});

describe('ProfileDetailView', () => {
  it.each(['grades', 'climbing-days', 'months', 'top-sends'] as const)(
    'shows a short placard for an empty %s',
    (kind) => {
      const { getByTestId } = render(
        <ProfileDetailView
          kind={kind}
          summary={EMPTY.summary}
          topSends={EMPTY.topSends}
          perspective="self"
          today={PROFILE_STORY_TODAY}
          onOpenTopSend={noop}
          bottomInset={0}
        />,
      );
      expect(getByTestId('empty').textContent).toBe('Nothing here yet');
    },
  );
});
