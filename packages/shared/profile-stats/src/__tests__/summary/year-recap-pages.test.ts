import { describe, expect, it } from 'vitest';
import type { ProfileTickFact } from '../../summary/facts';
import type { RecapBenchmarksFacts } from '../../summary/recap-benchmarks';
import type { ResolvedProfileScope } from '../../summary/scope';
import { buildYearRecap } from '../../summary/year-recap';
import { buildYearRecapPages, isYearRecapSoFar, yearRecapWeeks } from '../../summary/year-recap-pages';
import { fact, prepare, utc } from './fixtures';

const scope: Pick<ResolvedProfileScope, 'boardType' | 'layoutId'> = { boardType: null, layoutId: null };

/** `count` different climbs sent on a day, graded 16, 18, 20 in turn, the first a flash. */
function day(month: number, dayOfMonth: number, count: number, overrides: Partial<ProfileTickFact> = {}) {
  return Array.from({ length: count }, (_, index) =>
    fact({
      climbUuid: `${overrides.boardType ?? 'kilter'}-${month}-${dayOfMonth}-${index}`,
      difficulty: 16 + (index % 3) * 2,
      status: index === 0 ? 'flash' : 'send',
      climbedAt: utc(2026, month, dayOfMonth, 7, index),
      ...overrides,
    }),
  );
}

function pagesOf(facts: readonly ProfileTickFact[], today: string, pageScope = scope) {
  const ticks = prepare(facts).filter((tick) => tick.month.startsWith('2026-'));
  return buildYearRecapPages(buildYearRecap({ year: 2026, yearTicks: ticks }), pageScope, today);
}

describe('isYearRecapSoFar', () => {
  it('reads "so far" in the current year before December, never after', () => {
    expect(isYearRecapSoFar(2026, '2026-03-14')).toBe(true);
    expect(isYearRecapSoFar(2026, '2026-11-30')).toBe(true);
    expect(isYearRecapSoFar(2026, '2026-12-01')).toBe(false);
    expect(isYearRecapSoFar(2026, '2027-01-04')).toBe(false);
  });
});

describe('yearRecapWeeks', () => {
  it('reads a finished year as 52 weeks, though its clipped weeks make 53', () => {
    // 2026 starts on a Thursday: its first week is 1-4 January, its last 28-31 December.
    expect(yearRecapWeeks(2026, ['2026-01-01', '2026-01-04', '2026-12-31'], '2027-01-04')).toEqual({
      active: 2,
      total: 52,
    });
  });

  it('never counts more weeks climbed than the 52 it shows', () => {
    // A climb in each of 2026's 53 clipped weeks.
    const everyWeek = Array.from({ length: 53 }, (_, week) => {
      const day = new Date(Date.UTC(2026, 0, 1 + week * 7));
      return day.getUTCFullYear() === 2026 ? day.toISOString().slice(0, 10) : '2026-12-31';
    });
    expect(yearRecapWeeks(2026, everyWeek, '2027-01-04')).toEqual({ active: 52, total: 52 });
    // Still running on 30 December: the 53rd clipped week has started, and the count stays at 52.
    expect(yearRecapWeeks(2026, everyWeek, '2026-12-30')).toEqual({ active: 52, total: 52 });
  });

  it('counts only the weeks that have started in a running year', () => {
    // Saturday 14 March 2026 sits in the eleventh week of the year.
    expect(yearRecapWeeks(2026, ['2026-02-03', '2026-03-14'], '2026-03-14')).toEqual({ active: 2, total: 11 });
  });
});

describe('buildYearRecapPages', () => {
  it('has no pages for a thin year or no year', () => {
    expect(pagesOf(day(3, 14, 9), '2026-12-15')).toEqual([]);
    expect(buildYearRecapPages(null, scope, '2026-12-15')).toEqual([]);
  });

  it('tells a finished year on one board in seven pages', () => {
    const pages = pagesOf([...day(2, 3, 6), ...day(5, 9, 6)], '2027-01-10');
    expect(pages.map((page) => page.kind)).toEqual([
      'yearSends',
      'yearTopBoard',
      'yearDays',
      'yearMonths',
      'yearTopClimbs',
      'yearGrades',
      'yearShare',
    ]);
    expect(pages[0]).toMatchObject({ kind: 'yearSends', year: 2026, soFar: false, sends: 12, climbingDays: 2 });
    const [title] = pages;
    if (title.kind !== 'yearSends') {
      throw new Error('title first');
    }
    expect(title.months.every((month) => !month.upcoming)).toBe(true);
    expect(pages[1]).toMatchObject({
      kind: 'yearTopBoard',
      year: 2026,
      sends: 12,
      board: { boardType: 'kilter', layoutId: 1, sends: 12, climbingDays: 2, angle: 40, others: [] },
    });
    expect(pages[2]).toMatchObject({
      kind: 'yearDays',
      climbingDays: 2,
      sessions: 2,
      activeWeeks: 2,
      totalWeeks: 52,
      days: { year: 2026, climbedDates: ['2026-02-03', '2026-05-09'], today: null },
    });
    expect(pages[3]).toMatchObject({
      kind: 'yearMonths',
      busiestMonth: { month: '2026-02', sends: 6 },
      busiestDay: { date: '2026-02-03', sends: 6 },
    });
    expect(pages.at(-1)).toMatchObject({
      kind: 'yearShare',
      soFar: false,
      sends: 12,
      climbingDays: 2,
      sessions: 2,
      flashes: 2,
      hardest: { difficulty: 20, boardType: 'kilter' },
      shareable: true,
    });
  });

  it('adds the benchmarks page before the closing page for a year with a benchmark first sent', () => {
    const kilter = {
      boardType: 'kilter',
      layoutId: 1,
      angle: 40,
      benchmarkTerm: 'verified',
      done: 30,
      total: 260,
      firstSendsInPeriod: 9,
      completedGradesInPeriod: [22],
    };
    const facts: RecapBenchmarksFacts = {
      setup: kilter,
      setups: [kilter],
      grades: [{ difficulty: 22, done: 4, total: 4, completedOn: '2026-05-09' }],
      period: { month: null, year: 2026, firstSends: 9, examples: [] },
    };
    const ticks = prepare([...day(2, 3, 6), ...day(5, 9, 6)]);
    const pages = buildYearRecapPages(buildYearRecap({ year: 2026, yearTicks: ticks }), scope, '2027-01-10', {
      facts,
      gradeFormat: 'v-grade',
    });
    expect(pages.map((page) => page.kind).slice(-3)).toEqual(['yearGrades', 'benchmarks', 'yearShare']);
    expect(pages.at(-2)).toMatchObject({
      kind: 'benchmarks',
      period: { kind: 'year', year: 2026 },
      firstSends: 9,
      gradeLines: [{ label: 'V6' }],
    });
  });

  it('names the top board second, with the other boards, in place of the boards page', () => {
    const pages = pagesOf([...day(2, 3, 8), ...day(2, 4, 4, { boardType: 'tension', layoutId: 9 })], '2027-01-10');
    expect(pages.map((page) => page.kind)).not.toContain('yearBoards');
    expect(pages[1]).toMatchObject({
      kind: 'yearTopBoard',
      sends: 12,
      board: { boardType: 'kilter', layoutId: 1, sends: 8, others: [{ boardType: 'tension', layoutId: 9, sends: 4 }] },
    });
  });

  it('has no top-board page narrowed to a board, or for a board this build cannot name', () => {
    const facts = [...day(2, 3, 8), ...day(2, 4, 4, { layoutId: 8 })];
    expect(
      pagesOf(facts, '2027-01-10', { boardType: 'kilter', layoutId: null }).map((page) => page.kind),
    ).not.toContain('yearTopBoard');
    const unknown = pagesOf(day(2, 3, 10, { boardType: 'not-a-board' }), '2027-01-10');
    expect(unknown.map((page) => page.kind)).not.toContain('yearTopBoard');
  });

  it('keeps the boards page for an answer from before the top board existed', () => {
    const ticks = prepare([...day(2, 3, 8), ...day(2, 4, 4, { boardType: 'tension', layoutId: 9 })]);
    const result = buildYearRecap({ year: 2026, yearTicks: ticks });
    if (result.status !== 'ready') {
      throw new Error('expected a recap');
    }
    const pages = buildYearRecapPages({ ...result, recap: { ...result.recap, topBoard: null } }, scope, '2027-01-10');
    expect(pages.map((page) => page.kind)).not.toContain('yearTopBoard');
    expect(pages.find((page) => page.kind === 'yearBoards')).toEqual({
      kind: 'yearBoards',
      year: 2026,
      boards: [
        { boardType: 'kilter', sends: 8 },
        { boardType: 'tension', sends: 4 },
      ],
    });
  });

  it('marks the months after today as still to come in a running year, and says "so far"', () => {
    const pages = pagesOf([...day(1, 10, 6), ...day(3, 14, 6)], '2026-03-14');
    const title = pages[0];
    const months = pages[3];
    if (title.kind !== 'yearSends' || months.kind !== 'yearMonths') {
      throw new Error('title, top board, days, months');
    }
    expect(title.soFar).toBe(true);
    expect(months.months.map((month) => month.upcoming)).toEqual([
      false,
      false,
      false,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(pages[2]).toMatchObject({ kind: 'yearDays', totalWeeks: 11, days: { today: '2026-03-14' } });
  });

  it('labels a running year as itself from 1 December', () => {
    const pages = pagesOf(day(12, 1, 10), '2026-12-01');
    expect(pages[0]).toMatchObject({ kind: 'yearSends', soFar: false });
    expect(pages.at(-1)).toMatchObject({ kind: 'yearShare', soFar: false });
  });

  it('drops the climb pages when nothing sent was graded, and keeps the closing page', () => {
    const pages = pagesOf(day(4, 4, 10, { difficulty: null }), '2027-01-10');
    expect(pages.map((page) => page.kind)).toEqual([
      'yearSends',
      'yearTopBoard',
      'yearDays',
      'yearMonths',
      'yearShare',
    ]);
  });

  it('is not shareable narrowed to one layout', () => {
    const pages = pagesOf(day(4, 4, 10), '2027-01-10', { boardType: 'kilter', layoutId: 1 });
    expect(pages.at(-1)).toMatchObject({ kind: 'yearShare', boardType: 'kilter', layoutId: 1, shareable: false });
  });
});
