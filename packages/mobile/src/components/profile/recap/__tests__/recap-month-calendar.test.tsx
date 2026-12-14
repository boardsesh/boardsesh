// @vitest-environment jsdom
// The recap calendar draws every day of the month at every size: a day still to come keeps a
// mark when the discs are too small for numbers (the largest text sizes), so a month in progress
// never looks as if it ends today.
import { cleanup, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

type HostProps = { style?: unknown; children?: ReactNode };

function flatten(style: unknown): Record<string, unknown> {
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map(flatten));
  }
  return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
}

/** What a day cell looks like, from its style: the calendar's three marks, or nothing. */
function lookOf(style: Record<string, unknown>): string {
  if ('transform' in style) {
    return 'ahead-dot';
  }
  if ('backgroundColor' in style) {
    return 'climbed';
  }
  if ('borderWidth' in style) {
    return 'rest';
  }
  return 'blank';
}

vi.mock('react-native', () => ({
  View: ({ style, children }: HostProps) => {
    const flat = flatten(style);
    const isDay = typeof flat.borderRadius === 'number';
    return createElement('div', isDay ? { 'data-look': lookOf(flat) } : null, children);
  },
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));
vi.mock('../../../Text', () => ({
  Text: ({ children }: HostProps) => createElement('span', { 'data-text': true }, children),
}));

const { RecapMonthCalendar } = await import('../RecapMonthCalendar');

const DAYS = {
  month: '2026-12',
  climbedDates: ['2026-12-02', '2026-12-05', '2026-12-09', '2026-12-12'],
  today: '2026-12-13',
};

function looks(container: HTMLElement): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const cell of container.querySelectorAll('[data-look]')) {
    const look = cell.getAttribute('data-look') ?? 'blank';
    counts[look] = (counts[look] ?? 0) + 1;
  }
  return counts;
}

afterEach(cleanup);

describe('RecapMonthCalendar', () => {
  it('marks the days still to come when the discs are too small for numbers', () => {
    // 140 × 140 leaves discs of about 16pt: no numbers fit.
    const { container } = render(<RecapMonthCalendar days={DAYS} language="en-US" width={140} height={140} />);
    expect(container.querySelectorAll('[data-text]').length).toBe(7); // the weekday row only
    const counts = looks(container);
    expect(counts.climbed).toBe(4);
    expect(counts.rest).toBe(9);
    expect(counts['ahead-dot']).toBe(18);
  });

  it('numbers the days still to come when the discs are large enough', () => {
    const { container } = render(<RecapMonthCalendar days={DAYS} language="en-US" width={340} height={400} />);
    const counts = looks(container);
    expect(counts.climbed).toBe(4);
    expect(counts.rest).toBe(9);
    expect(counts['ahead-dot']).toBeUndefined();
    // Seven weekdays and all 31 day numbers.
    expect(container.querySelectorAll('[data-text]').length).toBe(7 + 31);
  });
});
