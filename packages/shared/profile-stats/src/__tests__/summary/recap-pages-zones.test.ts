import { describe, expect, it } from 'vitest';
import { buildProfileSummary } from '../../summary/build-profile-summary';
import type { ProfileTickFact } from '../../summary/facts';
import { createLocalCalendar, isoWeekStartOf } from '../../summary/month-bucket';
import { buildRecapPages, type RecapPage } from '../../summary/recap-pages';
import { fact } from './fixtures';

// The recap as the app builds it: the summary read in the viewer's zone, and
// "today" taken in that same zone (`ProfileRecapPlayer`). Every date here is an
// instant, so the result is the same whatever zone the test machine runs in.

const KIRITIMATI = 'Pacific/Kiritimati'; // UTC+14
const MINUS_TWELVE = 'Etc/GMT+12'; // UTC-12
const ADAK = 'America/Adak'; // UTC-9 in summer, UTC-10 from 1 November 2026

function sendsAt(instants: readonly string[]): ProfileTickFact[] {
  return instants.map((climbedAt, index) => fact({ climbUuid: `climb-${index}`, climbedAt }));
}

function tenSendsFrom(startIso: string): ProfileTickFact[] {
  const start = Date.parse(startIso);
  return sendsAt(Array.from({ length: 10 }, (_, minute) => new Date(start + minute * 60_000).toISOString()));
}

function recapIn(facts: readonly ProfileTickFact[], timeZone: string, now: number, month?: string) {
  const scope = month ? { period: 'month' as const, month } : { period: 'month' as const };
  const summary = buildProfileSummary({ facts, scope, timeZone, now, perspective: 'self' });
  const today = createLocalCalendar(summary.scope.timeZone).dateOf(now);
  return { summary, today, pages: buildRecapPages(summary.recap, summary, today) };
}

function pageOf<Kind extends RecapPage['kind']>(pages: readonly RecapPage[], kind: Kind) {
  return pages.find((page): page is Extract<RecapPage, { kind: Kind }> => page.kind === kind);
}

describe('buildRecapPages at the edges of a month and a zone', () => {
  // 30 November 2026 10:30 UTC is 1 December 00:30 in Kiritimati and 29 November 22:30 at UTC-12.
  const facts = tenSendsFrom('2026-11-30T10:30:00Z');
  const now = Date.parse('2026-11-30T11:00:00Z');

  it('puts sends just past midnight in UTC+14 in the new month, with every later week still to come', () => {
    const { summary, today, pages } = recapIn(facts, KIRITIMATI, now);
    expect(today).toBe('2026-12-01');
    expect(summary.recap).toMatchObject({ month: '2026-12', kind: 'full' });
    expect(pageOf(pages, 'sessions')?.days).toEqual({
      month: '2026-12',
      climbedDates: ['2026-12-01'],
      today: '2026-12-01',
    });
    const weeks = pageOf(pages, 'weeks')?.weeks ?? [];
    expect(weeks.map((week) => [week.firstDate, week.sends, week.upcoming])).toEqual([
      ['2026-12-01', 10, false],
      ['2026-12-07', 0, true],
      ['2026-12-14', 0, true],
      ['2026-12-21', 0, true],
      ['2026-12-28', 0, true],
    ]);
  });

  it('keeps the same sends in the old month at UTC-12, where the last week has not started', () => {
    const { summary, today, pages } = recapIn(facts, MINUS_TWELVE, now);
    expect(today).toBe('2026-11-29');
    expect(summary.recap).toMatchObject({ month: '2026-11', kind: 'full' });
    const weeks = pageOf(pages, 'weeks')?.weeks ?? [];
    // November 2026 starts on a Sunday: its first week is that one day.
    expect(weeks.map((week) => [week.firstDate, week.lastDate, week.sends, week.upcoming])).toEqual([
      ['2026-11-01', '2026-11-01', 0, false],
      ['2026-11-02', '2026-11-08', 0, false],
      ['2026-11-09', '2026-11-15', 0, false],
      ['2026-11-16', '2026-11-22', 0, false],
      ['2026-11-23', '2026-11-29', 10, false],
      ['2026-11-30', '2026-11-30', 0, true],
    ]);
  });

  it('reads the night the clocks go back as local dates, with Monday weeks matching the weekly series', () => {
    // Adak leaves daylight time at 02:00 on Sunday 1 November 2026 (11:00 UTC).
    const crossing = [
      ...sendsAt([
        '2026-11-01T08:30:00Z', // 31 October 23:30, daylight time: October
        '2026-11-01T09:30:00Z', // 1 November 00:30, daylight time
        '2026-11-01T11:30:00Z', // 1 November 01:30, standard time
        '2026-11-02T09:30:00Z', // 1 November 23:30, standard time
        '2026-11-02T10:30:00Z', // 2 November 00:30: the next week
      ]),
      ...tenSendsFrom('2026-11-20T20:00:00Z').map((tick) => ({ ...tick, climbUuid: `late-${tick.climbUuid}` })),
    ];
    const { summary, pages } = recapIn(crossing, ADAK, Date.parse('2026-12-02T20:00:00Z'), '2026-11');
    expect(summary.scope.timeZone).toBe(ADAK);
    expect(summary.recap).toMatchObject({ month: '2026-11', kind: 'full' });
    const weeks = pageOf(pages, 'weeks')?.weeks ?? [];
    expect(weeks[0]).toMatchObject({ firstDate: '2026-11-01', lastDate: '2026-11-01', sends: 3 });
    expect(weeks[1]).toMatchObject({ firstDate: '2026-11-02', sends: 1 });
    expect(weeks.reduce((sum, week) => sum + week.sends, 0)).toBe(pageOf(pages, 'sends')?.sends);
    expect(weeks.every((week) => !week.upcoming)).toBe(true);
    // A week that starts inside the month starts on the Monday the weekly series uses.
    const seriesStarts = new Set(summary.weekSeries.map((week) => week.weekStart));
    for (const week of weeks.slice(1)) {
      expect(isoWeekStartOf(week.firstDate)).toBe(week.firstDate);
      if (week.firstDate >= summary.weekSeries[0].weekStart) {
        expect(seriesStarts.has(week.firstDate)).toBe(true);
      }
    }
  });
});
