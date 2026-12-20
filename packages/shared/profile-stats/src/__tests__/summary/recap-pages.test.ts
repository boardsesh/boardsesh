import { describe, expect, it } from 'vitest';
import type { ProfileTickFact } from '../../summary/facts';
import { buildMonthSeries } from '../../summary/month-series';
import { buildRecap } from '../../summary/recap';
import type { RecapBenchmarksFacts } from '../../summary/recap-benchmarks';
import { buildRecapPages } from '../../summary/recap-pages';
import { decemberSends, fact, prepare, utc } from './fixtures';

const scope = { boardType: 'kilter', layoutId: null };
/** A viewer reading December 2026 in January: the whole month is behind them. */
const JANUARY = '2027-01-04';

function recapAndSummaryOf(facts: readonly ProfileTickFact[]) {
  const ticks = prepare(facts);
  const recap = buildRecap({ month: '2026-12', monthTicks: ticks.filter((tick) => tick.month === '2026-12') });
  return { recap, summary: { scope, monthSeries: buildMonthSeries(ticks) } };
}

function pagesOf(facts: readonly ProfileTickFact[], today = JANUARY) {
  const { recap, summary } = recapAndSummaryOf(facts);
  return buildRecapPages(recap, summary, today);
}

describe('buildRecapPages', () => {
  it('has no pages without a recap', () => {
    expect(buildRecapPages(null, { scope, monthSeries: [] }, JANUARY)).toEqual([]);
  });

  it('tells a full month in six pages: volume and consistency first, one grade page', () => {
    // 12 sends on 8 December (grades 14-20, four flashes), 2 attempts on the 9th.
    const facts = [
      ...decemberSends(12),
      fact({ climbUuid: 'project', status: 'attempt', climbedAt: utc(2026, 12, 9, 7) }),
      fact({ climbUuid: 'project', status: 'attempt', climbedAt: utc(2026, 12, 9, 8) }),
    ];
    const pages = pagesOf(facts);
    expect(pages.map((page) => page.kind)).toEqual(['sends', 'sessions', 'weeks', 'topClimb', 'grades', 'share']);
    // Read in January, December is over: no day is still to come.
    const days = { month: '2026-12', climbedDates: ['2026-12-08', '2026-12-09'], today: null };
    expect(pages[0]).toEqual({ kind: 'sends', month: '2026-12', sends: 12, climbingDays: 2, days });
    expect(pages[1]).toEqual({ kind: 'sessions', month: '2026-12', sessions: 2, climbingDays: 2, days });
    expect(pages[3]).toMatchObject({ kind: 'topClimb', climb: { difficulty: 20 } });
    expect(pages[4]).toMatchObject({
      kind: 'grades',
      rows: [{ difficulty: 20 }, { difficulty: 18 }, { difficulty: 16 }, { difficulty: 14 }],
      flashes: 4,
      hardest: { difficulty: 20, boardType: 'kilter' },
    });
    expect(pages[5]).toEqual({
      kind: 'share',
      month: '2026-12',
      sends: 12,
      climbingDays: 2,
      sessions: 2,
      flashes: 4,
      hardest: { difficulty: 20, boardType: 'kilter' },
      days,
      boardType: 'kilter',
      layoutId: null,
      shareable: true,
    });
  });

  it('never has a page of grade tiles, and never a second grade page', () => {
    const kinds = pagesOf(decemberSends(12)).map((page) => page.kind);
    expect(kinds.filter((kind) => kind === 'grades')).toHaveLength(1);
    expect(kinds).not.toContain('hardest');
  });

  it('cuts the month into its weeks, clipped to the month, and names the busiest day', () => {
    // December 2026 starts on a Tuesday: the first week is 1-6 December, the last 28-31.
    const facts = [
      ...decemberSends(4, 2, 'sess-a'),
      ...decemberSends(5, 12, 'sess-b'),
      ...decemberSends(3, 29, 'sess-c'),
      fact({ climbUuid: 'project', status: 'attempt', sessionId: 'sess-d', climbedAt: utc(2026, 12, 16, 7) }),
    ];
    const weeks = pagesOf(facts).find((page) => page.kind === 'weeks');
    expect(weeks).toEqual({
      kind: 'weeks',
      month: '2026-12',
      weeks: [
        { firstDate: '2026-12-01', lastDate: '2026-12-06', sends: 4, sessions: 1, upcoming: false },
        { firstDate: '2026-12-07', lastDate: '2026-12-13', sends: 5, sessions: 1, upcoming: false },
        { firstDate: '2026-12-14', lastDate: '2026-12-20', sends: 0, sessions: 1, upcoming: false },
        { firstDate: '2026-12-21', lastDate: '2026-12-27', sends: 0, sessions: 0, upcoming: false },
        { firstDate: '2026-12-28', lastDate: '2026-12-31', sends: 3, sessions: 1, upcoming: false },
      ],
      busiestDay: { date: '2026-12-12', sends: 5 },
    });
  });

  it('marks the weeks of a month in progress that have not started: never a week off', () => {
    const facts = [...decemberSends(6, 2, 'sess-a'), ...decemberSends(5, 12, 'sess-b')];
    const upcomingOn = (today: string) => {
      const page = pagesOf(facts, today).find((candidate) => candidate.kind === 'weeks');
      return page?.kind === 'weeks' ? page.weeks.map((week) => week.upcoming) : null;
    };
    // Sunday 13 December: the weeks from the 14th are still to come.
    expect(upcomingOn('2026-12-13')).toEqual([false, false, true, true, true]);
    // Monday 14 December: this week has started, and is drawn as one.
    expect(upcomingOn('2026-12-14')).toEqual([false, false, false, true, true]);
    // The last day of the month: nothing is still to come.
    expect(upcomingOn('2026-12-31')).toEqual([false, false, false, false, false]);
    const sunday = pagesOf(facts, '2026-12-13').find((page) => page.kind === 'weeks');
    expect(sunday).toMatchObject({ weeks: [{ sends: 6 }, { sends: 5 }, { sends: 0 }, { sends: 0 }, { sends: 0 }] });
  });

  it('keeps today while the month is the current one, as the share card does', () => {
    const facts = decemberSends(12);
    const todayOn = (today: string) => pagesOf(facts, today).find((page) => page.kind === 'sessions');
    expect(todayOn('2026-12-13')).toMatchObject({ days: { today: '2026-12-13' } });
    expect(todayOn('2026-12-31')).toMatchObject({ days: { today: '2026-12-31' } });
    expect(todayOn(JANUARY)).toMatchObject({ days: { today: null } });
  });

  it('does not offer a share card for a recap narrowed to one layout: the card reads the board type', () => {
    const { recap } = recapAndSummaryOf(decemberSends(12));
    const narrowed = buildRecapPages(recap, { scope: { boardType: 'kilter', layoutId: 1 }, monthSeries: [] }, JANUARY);
    expect(narrowed.at(-1)).toMatchObject({ kind: 'share', shareable: false });
  });

  describe('a month under the minimum', () => {
    // Twenty harder November sends, then three in December over two days.
    const facts = [
      ...Array.from({ length: 20 }, (_, index) =>
        fact({ climbUuid: `nov-${index}`, difficulty: 26, climbedAt: utc(2026, 11, 10, 7, index) }),
      ),
      fact({ climbUuid: 'dec-a', difficulty: 16, climbedAt: utc(2026, 12, 3, 7) }),
      fact({ climbUuid: 'dec-b', difficulty: 20, status: 'flash', climbedAt: utc(2026, 12, 3, 8) }),
      fact({ climbUuid: 'dec-c', difficulty: 18, climbedAt: utc(2026, 12, 10, 7) }),
    ];

    it('tells that month in five pages, the weeks left out, and can be shared', () => {
      const pages = pagesOf(facts);
      expect(pages.map((page) => page.kind)).toEqual(['sends', 'sessions', 'topClimb', 'grades', 'share']);
      const days = { month: '2026-12', climbedDates: ['2026-12-03', '2026-12-10'], today: null };
      expect(pages[0]).toEqual({ kind: 'sends', month: '2026-12', sends: 3, climbingDays: 2, days });
      expect(pages[2]).toMatchObject({ kind: 'topClimb', climb: { climbUuid: 'dec-b', difficulty: 20 } });
      expect(pages[3]).toMatchObject({
        kind: 'grades',
        rows: [{ difficulty: 20 }, { difficulty: 18 }, { difficulty: 16 }],
      });
      expect(pages[4]).toMatchObject({ kind: 'share', sends: 3, flashes: 1, days, shareable: true });
    });

    it('marks the days still to come while the month runs', () => {
      expect(pagesOf(facts, '2026-12-13')[0]).toMatchObject({ days: { today: '2026-12-13' } });
    });
  });

  it('drops the pages an ungraded recap has nothing for', () => {
    const pages = pagesOf([fact({ difficulty: null, climbedAt: utc(2026, 12, 3, 7) })]);
    expect(pages.map((page) => page.kind)).toEqual(['sends', 'sessions', 'share']);
    expect(pages[0]).toMatchObject({ sends: 1 });
  });

  it('drops the grades page for a single graded send: "most of your sends" needs more than one', () => {
    const one = pagesOf([fact({ difficulty: 20, status: 'flash', climbedAt: utc(2026, 12, 3, 7) })]);
    expect(one.map((page) => page.kind)).toEqual(['sends', 'sessions', 'topClimb', 'share']);
    // The closing card still carries the flash and the hardest send.
    expect(one.at(-1)).toMatchObject({ sends: 1, flashes: 1, hardest: { difficulty: 20 }, shareable: true });

    const withUngraded = pagesOf([
      fact({ climbUuid: 'graded', difficulty: 20, climbedAt: utc(2026, 12, 3, 7) }),
      fact({ climbUuid: 'ungraded', difficulty: null, climbedAt: utc(2026, 12, 3, 8) }),
    ]);
    expect(withUngraded.map((page) => page.kind)).not.toContain('grades');

    const two = pagesOf([
      fact({ climbUuid: 'first', difficulty: 18, climbedAt: utc(2026, 12, 3, 7) }),
      fact({ climbUuid: 'second', difficulty: 20, climbedAt: utc(2026, 12, 3, 8) }),
    ]);
    expect(two.map((page) => page.kind)).toEqual(['sends', 'sessions', 'topClimb', 'grades', 'share']);
  });

  it('falls back to the session dates when the month series lacks the month', () => {
    const { recap } = recapAndSummaryOf(decemberSends(12));
    const sessions = buildRecapPages(recap, { scope, monthSeries: [] }, JANUARY).find(
      (page) => page.kind === 'sessions',
    );
    expect(sessions).toMatchObject({ days: { climbedDates: ['2026-12-08'] } });
  });

  it('adds the benchmarks page before the closing page, only for a month with a benchmark first sent', () => {
    const { recap, summary } = recapAndSummaryOf(decemberSends(12));
    const tension = {
      boardType: 'tension',
      layoutId: 10,
      angle: 40,
      benchmarkTerm: 'benchmark',
      done: 12,
      total: 100,
      firstSendsInPeriod: 2,
      completedGradesInPeriod: [],
    };
    const answer = (month: string, firstSends: number): RecapBenchmarksFacts => ({
      setup: tension,
      setups: [{ ...tension, firstSendsInPeriod: firstSends }],
      grades: [],
      period: { month, year: null, firstSends, examples: [] },
    });
    const kinds = (facts: RecapBenchmarksFacts | null) =>
      buildRecapPages(recap, summary, JANUARY, { facts, gradeFormat: 'v-grade' }).map((page) => page.kind);
    expect(kinds(answer('2026-12', 2))).toEqual([
      'sends',
      'sessions',
      'weeks',
      'topClimb',
      'grades',
      'benchmarks',
      'share',
    ]);
    // None first sent, no answer, or an answer for another month: no page and no gap.
    expect(kinds(answer('2026-12', 0))).not.toContain('benchmarks');
    expect(kinds(null)).not.toContain('benchmarks');
    expect(kinds(answer('2026-11', 2))).not.toContain('benchmarks');
    expect(buildRecapPages(recap, summary, JANUARY).map((page) => page.kind)).not.toContain('benchmarks');
  });
});
