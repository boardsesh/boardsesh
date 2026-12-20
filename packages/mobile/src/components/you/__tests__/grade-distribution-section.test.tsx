// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { RawStackedBars } from '@boardsesh/profile-stats';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: { count?: number; grade?: string }) =>
      opts?.count != null ? `${key}:${opts.count}:${opts.grade}` : key,
  }),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ colorScheme: 'dark', systemColors: { secondaryLabel: '#888' } }),
}));
vi.mock('../../../theme/tokens', () => ({ spacing: { 2: 8, 3: 12, 4: 16 } }));
vi.mock('../profile-chart-colors', () => ({
  layoutChartColor: () => '#123456',
  gradeBadgeColor: (grade: string) => `color-${grade}`,
}));

type ElementProps = { children?: ReactNode; testID?: string; accessibilityLabel?: string };
vi.mock('react-native', () => ({
  View: ({ children, testID, accessibilityLabel }: ElementProps) =>
    createElement('div', { 'data-testid': testID, 'aria-label': accessibilityLabel }, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));
vi.mock('../../Text', () => ({ Text: ({ children }: ElementProps) => createElement('span', {}, children) }));
vi.mock('../../Card', () => ({ Card: ({ children }: ElementProps) => createElement('section', {}, children) }));
vi.mock('../../SectionHeader', () => ({
  SectionHeader: ({ title }: { title: string }) => createElement('h2', {}, title),
}));
vi.mock('../YouCharts', () => ({
  StackedBarChart: ({ bars, trackAs }: { bars: unknown[] | null; trackAs?: string }) =>
    createElement('div', {
      'data-testid': 'stacked-bar-chart',
      'data-bars': bars?.length ?? 0,
      'data-track-as': trackAs,
    }),
}));

import { GradeDistributionSection } from '../GradeDistributionSection';

function stacked(counts: Record<string, number>): RawStackedBars {
  return {
    legend: [{ key: 'kilter-1', label: 'Kilter' }],
    bars: Object.entries(counts).map(([grade, value]) => ({
      key: grade,
      label: grade,
      segments: [{ key: 'kilter-1', label: 'Kilter', value }],
    })),
  };
}

describe('GradeDistributionSection', () => {
  it('draws one dot per send, grouped by grade, under 12 sends', () => {
    const { getByTestId, queryByTestId, container } = render(
      <GradeDistributionSection stackedBars={stacked({ V3: 2, V4: 2, V5: 1, V6: 1 })} filtered={false} />,
    );
    expect(queryByTestId('stacked-bar-chart')).toBeNull();
    const strip = getByTestId('grade-dot-strip');
    expect(strip.textContent).toContain('stats.gradeDots.summary:6:V6');
    expect(strip.getAttribute('aria-label')).toContain('stats.gradeDots.column:2:V3');
    // Four grade labels, never cut.
    expect(['V3', 'V4', 'V5', 'V6'].every((grade) => container.textContent?.includes(grade))).toBe(true);
  });

  it('drops "so far" when a board or time filter is on', () => {
    const { getByTestId } = render(<GradeDistributionSection stackedBars={stacked({ V3: 2, V4: 3 })} filtered />);
    const strip = getByTestId('grade-dot-strip');
    expect(strip.textContent).toContain('stats.gradeDots.summaryFiltered:5:V4');
    expect(strip.textContent).not.toContain('stats.gradeDots.summary:');
  });

  it('keeps the regular chart at 12 sends', () => {
    const { getByTestId, queryByTestId } = render(
      <GradeDistributionSection stackedBars={stacked({ V3: 6, V4: 6 })} filtered={false} />,
    );
    expect(queryByTestId('grade-dot-strip')).toBeNull();
    expect(getByTestId('stacked-bar-chart').getAttribute('data-bars')).toBe('2');
    // The chart reports `Profile Chart Interacted` under its Progress id.
    expect(getByTestId('stacked-bar-chart').getAttribute('data-track-as')).toBe('grade_distribution');
  });

  it('keeps the chart’s own empty state when there is nothing to draw', () => {
    const { getByTestId } = render(<GradeDistributionSection stackedBars={null} filtered={false} />);
    expect(getByTestId('stacked-bar-chart').getAttribute('data-bars')).toBe('0');
  });
});
