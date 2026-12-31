import { describe, expect, it } from 'vitest';
import dayjs from 'dayjs';
import { buildProgressCharts } from '../progress-charts';
import type { ProfileTickFact } from '../summary';
import { deriveProfileViewModel } from '../derive-view-model';

const now = Date.parse('2026-12-25T10:00:00Z');
const charts = { timeframe: 'all', gradeFormat: 'v-grade', comparisonMode: 'trailing' } as const;

function entry(overrides: Partial<ProfileTickFact> = {}) {
  const fact: ProfileTickFact = {
    boardType: 'kilter',
    layoutId: 1,
    uuid: 'secret-event',
    climbUuid: 'special-send',
    status: 'send',
    climbedAt: '2026-12-23 18:00:00',
    dayPrecision: false,
    reportingDate: null,
    sessionId: 'secret-invite',
    inferredSessionId: null,
    difficulty: 22,
    angle: 40,
    attemptCount: 2,
    climbName: 'Secret climb',
    origin: 'native',
    isMirror: false,
    ...overrides,
  };
  return { fact };
}

describe('aggregate progress chart projection', () => {
  it('matches the previous chart calculations without exposing intermediate logbook rows', () => {
    const rows = [entry(), entry({ climbUuid: 'second', status: 'flash', difficulty: 16 })];
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const result = buildProgressCharts(rows, { timeZone: zone, charts }, now);
    const old = deriveProfileViewModel({
      ...charts,
      now: dayjs(now),
      selectedBoard: 'all',
      profileStats: null,
      fromDate: '',
      toDate: '',
      allBoardsTicks: {
        kilter: rows.map(({ fact }) => ({
          ...fact,
          climbed_at: fact.climbedAt,
          tries: fact.attemptCount,
        })),
      },
    });
    expect(result.weeklyBars).toEqual(old.weeklyBars);
    expect(result.aggregatedStackedBars).toEqual(old.aggregatedStackedBars);
    expect(result.aggregatedFlashRedpointBars).toEqual(old.aggregatedFlashRedpointBars);
    expect(result.activityHeatmap).toEqual(old.activityHeatmap);
    expect(result.vPointsTimeline).toEqual(old.vPointsTimeline);
    expect(result.hardestFlash).toEqual(old.hardestFlash);
    expect(JSON.stringify(result)).not.toMatch(/filteredLogbook|secret-event|special-send|secret-invite|Secret climb/);
  });

  it('honors the viewer zone and preserves a reported day, including custom ranges', () => {
    const rows = [entry(), entry({ dayPrecision: true, reportingDate: '2026-12-23' })];
    const scope = { charts: { ...charts, timeframe: 'custom', fromDate: '2026-12-24', toDate: '2026-12-24' } } as const;
    expect(buildProgressCharts(rows, { ...scope, timeZone: 'Pacific/Auckland' }, now).activityCount).toBe(1);
    expect(buildProgressCharts(rows, { ...scope, timeZone: 'UTC' }, now).activityCount).toBe(0);
  });

  it('bounds gaps in imported dates while carrying earlier V-points into the first week', () => {
    const old = entry({ climbedAt: '1900-01-01 12:00:00' });
    const result = buildProgressCharts([old, entry()], { timeZone: 'UTC', charts }, now);
    expect(result.weeklyBars).toHaveLength(52);
    expect(result.vPointsTimeline?.weekLabels).toHaveLength(104);
    const points = result.vPointsTimeline?.series[0].data;
    expect(points?.[0]).toBeGreaterThan(0);
    expect(points?.at(-1)).toBe(2 * (points?.[0] ?? 0));
  });

  it('supports board, layout, angle, comparison and grade controls', () => {
    const rows = [entry(), entry({ layoutId: 8 }), entry({ angle: 50 }), entry({ boardType: 'tension' })];
    const result = buildProgressCharts(
      rows,
      {
        boardType: 'kilter',
        layoutId: 1,
        charts: { timeframe: 'lastWeek', comparisonMode: 'yearOverYear', gradeFormat: 'font', angle: 40 },
      },
      now,
    );
    expect(result.activityCount).toBe(1);
    expect(result.periodComparison?.mode).toBe('yearOverYear');
    expect(result.hardestSend?.label).not.toMatch(/^V/);
  });
});
