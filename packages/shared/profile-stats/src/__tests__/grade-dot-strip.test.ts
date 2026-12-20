import { describe, expect, it } from 'vitest';
import dayjs from 'dayjs';
import { buildAggregatedStackedBars } from '../chart-builders';
import { buildGradeDotStrip, GRADE_DOT_STRIP_SEND_LIMIT, gradeDotStripOf } from '../grade-dot-strip';
import type { LogbookEntry, RawStackedBars } from '../types';

// Real grade taxonomy, no mocks: difficulty 16 → V3, 18 → V4, 20 → V5, 22 → V6.
const NOW = dayjs('2026-12-14T12:00:00.000Z');

function sends(count: number, difficulty: number, prefix: string, extra: Partial<LogbookEntry> = {}): LogbookEntry[] {
  return Array.from({ length: count }, (_, index) => ({
    climbed_at: NOW.subtract(index, 'day').toISOString(),
    difficulty,
    tries: 1,
    angle: 40,
    status: 'send',
    layoutId: 1,
    climbUuid: `${prefix}-${index}`,
    ...extra,
  }));
}

function stripFor(ticks: Record<string, LogbookEntry[]>) {
  return buildGradeDotStrip(buildAggregatedStackedBars(ticks, 'all', 'v-grade', '', '', NOW));
}

describe('buildGradeDotStrip', () => {
  it('draws nothing for no sends', () => {
    expect(buildGradeDotStrip(null)).toBeNull();
    expect(stripFor({})).toBeNull();
    expect(stripFor({ kilter: sends(3, 16, 'try', { status: 'attempt' }) })).toBeNull();
  });

  it('draws one dot for one send', () => {
    expect(stripFor({ kilter: sends(1, 22, 'one') })).toEqual({
      columns: [{ grade: 'V6', count: 1 }],
      totalSends: 1,
      hardestGrade: 'V6',
    });
  });

  it('groups six sends by grade, easiest first', () => {
    const strip = stripFor({
      kilter: [...sends(1, 22, 'v6'), ...sends(1, 20, 'v5'), ...sends(2, 18, 'v4'), ...sends(2, 16, 'v3')],
    });
    expect(strip).toEqual({
      columns: [
        { grade: 'V3', count: 2 },
        { grade: 'V4', count: 2 },
        { grade: 'V5', count: 1 },
        { grade: 'V6', count: 1 },
      ],
      totalSends: 6,
      hardestGrade: 'V6',
    });
  });

  it('still draws at eleven sends', () => {
    const strip = stripFor({ kilter: [...sends(10, 16, 'v3'), ...sends(1, 18, 'v4')] });
    expect(strip?.totalSends).toBe(11);
    expect(strip?.columns).toEqual([
      { grade: 'V3', count: 10 },
      { grade: 'V4', count: 1 },
    ]);
  });

  it('steps aside at twelve sends so the regular chart draws', () => {
    expect(GRADE_DOT_STRIP_SEND_LIMIT).toBe(12);
    expect(stripFor({ kilter: [...sends(11, 16, 'v3'), ...sends(1, 18, 'v4')] })).toBeNull();
  });

  it('merges one grade across boards and layouts into one column', () => {
    const strip = stripFor({
      kilter: [...sends(2, 16, 'kilter-a'), ...sends(1, 16, 'kilter-b', { layoutId: 8 })],
      tension: sends(1, 16, 'tension'),
    });
    expect(strip?.columns).toEqual([{ grade: 'V3', count: 4 }]);
  });

  it('keeps the chart order and drops empty grades', () => {
    const stacked: RawStackedBars = {
      legend: [{ key: 'kilter-1', label: 'Kilter' }],
      bars: [
        { key: 'V2', label: 'V2', segments: [{ key: 'kilter-1', label: 'Kilter', value: 1 }] },
        { key: 'V3', label: 'V3', segments: [{ key: 'kilter-1', label: 'Kilter', value: 0 }] },
        { key: 'V10', label: 'V10', segments: [{ key: 'kilter-1', label: 'Kilter', value: 2 }] },
      ],
    };
    expect(buildGradeDotStrip(stacked)).toEqual({
      columns: [
        { grade: 'V2', count: 1 },
        { grade: 'V10', count: 2 },
      ],
      totalSends: 3,
      hardestGrade: 'V10',
    });
  });

  it('counts a climb sent twice once, like the bar chart', () => {
    const twice = sends(2, 16, 'repeat').map((entry) => ({ ...entry, climbUuid: 'same-climb' }));
    expect(stripFor({ kilter: twice })?.totalSends).toBe(1);
  });
});

describe('gradeDotStripOf', () => {
  it('takes counted columns, easiest first, and drops empty grades', () => {
    expect(
      gradeDotStripOf([
        { grade: 'V3', count: 2 },
        { grade: 'V4', count: 0 },
        { grade: 'V6', count: 1 },
      ]),
    ).toEqual({
      columns: [
        { grade: 'V3', count: 2 },
        { grade: 'V6', count: 1 },
      ],
      totalSends: 3,
      hardestGrade: 'V6',
    });
  });

  it('draws nothing with no sends, or with enough for the regular chart', () => {
    expect(gradeDotStripOf([])).toBeNull();
    expect(gradeDotStripOf([{ grade: 'V3', count: 0 }])).toBeNull();
    expect(gradeDotStripOf([{ grade: 'V3', count: GRADE_DOT_STRIP_SEND_LIMIT }])).toBeNull();
  });
});
