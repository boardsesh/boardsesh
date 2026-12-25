// "Your points" view model (#8409), worded through the real English catalog so
// the plurals, the split line and the revoked labels read as a climber sees them.
import i18next from 'i18next';
import { beforeAll, describe, expect, it } from 'vitest';
import enContributions from '@boardsesh/i18n/locales/en-US/contributions.json';
import type { ContributionStanding } from '@boardsesh/graphql/operations';
import {
  STORY_CONTRIBUTIONS_NOW,
  STORY_EMPTY_STANDING,
  STORY_POPULATED_GROUPS,
  STORY_REVOKED_GROUPS,
  STORY_STANDING,
} from '../../../dev/fixtures/contributions';
import { formatHistoryDay } from '../contribution-row-model';
import {
  buildContributionHeader,
  buildContributionListRows,
  buildContributionsBody,
  formatHistoryMonth,
  type ContributionListRow,
  type ContributionsBodyInput,
  type MonthTotalsInput,
  utcMonthKey,
} from '../contributions-view-model';

type Translate = (key: string, options?: Record<string, unknown>) => string;
let t: Translate;

beforeAll(async () => {
  const instance = i18next.createInstance();
  await instance.init({
    lng: 'en-US',
    resources: { 'en-US': { contributions: enContributions } },
    ns: ['contributions'],
    defaultNS: 'contributions',
    interpolation: { escapeValue: false },
  });
  t = (key, options) => instance.t(key, options);
});

/** December 2026 is this month; every page is loaded. */
const WHOLE: MonthTotalsInput = { currentMonth: '2026-12', pointsThisMonth: 79, historyComplete: true };

function monthCaptions(rows: ContributionListRow[]) {
  return rows.flatMap((row) => (row.type === 'month' ? [[row.title, row.caption]] : []));
}

function bodyInput(overrides: Partial<ContributionsBodyInput> = {}): ContributionsBodyInput {
  return {
    signedOut: false,
    blockedReason: null,
    loading: false,
    standing: STORY_STANDING,
    groups: STORY_POPULATED_GROUPS,
    historyComplete: true,
    t,
    locale: 'en-US',
    now: STORY_CONTRIBUTIONS_NOW,
    ...overrides,
  };
}

function groupRows(rows: ContributionListRow[]) {
  return rows.flatMap((row) => (row.type === 'group' ? [row] : []));
}

describe('buildContributionHeader', () => {
  it('reads the rung, the progress to the next one and the four-way split', () => {
    const header = buildContributionHeader(STORY_STANDING, t, 'en-US');
    expect(header.title).toBe('Rung 4');
    expect(header.progress).toBe('260 points · 240 to Rung 5');
    expect(header.split).toBe('Climbing 150 · Setting 26 · Help 64 · Invites 20');
    expect(header.pending).toBe('New points show up within a few minutes.');
    // (260 - 250) / (500 - 250)
    expect(header.progressFraction).toBeCloseTo(10 / 250);
  });

  it('leaves Invites out while the server shows no invite points (below 5 counted signups)', () => {
    const header = buildContributionHeader({ ...STORY_STANDING, communityPoints: 0 }, t, 'en-US');
    expect(header.split).toBe('Climbing 150 · Setting 26 · Help 64');
  });

  it('names the first rung below it, with no rung 0', () => {
    const standing: ContributionStanding = { ...STORY_EMPTY_STANDING, lifetimePoints: 4, climbingPoints: 4 };
    const header = buildContributionHeader(standing, t, 'en-US');
    expect(header.title).toBe('First rung at 25 points');
    expect(header.progress).toBe('4 points · 21 to Rung 1');
    expect(header.progressFraction).toBeCloseTo(4 / 25);
  });

  it('says one point in the singular and formats big numbers for the locale', () => {
    const one: ContributionStanding = { ...STORY_EMPTY_STANDING, lifetimePoints: 1, climbingPoints: 1 };
    expect(buildContributionHeader(one, t, 'en-US').progress).toBe('1 point · 24 to Rung 1');
    const ladder: ContributionStanding = {
      ...STORY_STANDING,
      lifetimePoints: 3500,
      climbingPoints: 2000,
      settingPoints: 100,
      helpPoints: 1200,
      communityPoints: 200,
      rung: 7,
      rungFloor: 2000,
      nextRungAt: 4000,
    };
    const header = buildContributionHeader(ladder, t, 'en-US');
    expect(header.progress).toBe('3,500 points · 500 to Rung 8');
    expect(header.split).toBe('Climbing 2,000 · Setting 100 · Help 1,200 · Invites 200');
  });

  it('keeps the track between empty and full', () => {
    const past = buildContributionHeader({ ...STORY_STANDING, lifetimePoints: 900 }, t, 'en-US');
    expect(past.progressFraction).toBe(1);
    expect(past.progress).toContain('0 to Rung 5');
  });
});

describe('buildContributionListRows', () => {
  it('titles this month with the standing, which matches its rows and leaves the invites out', () => {
    // The server's `pointsThisMonth` counts the month sections' kinds only, so
    // this month's heading adds up to its rows; the invites sit under All time.
    const thisMonthRows = STORY_POPULATED_GROUPS.filter(
      (group) => !group.revoked && group.period.startsWith(utcMonthKey(STORY_CONTRIBUTIONS_NOW)),
    );
    expect(STORY_STANDING.pointsThisMonth).toBe(thisMonthRows.reduce((sum, group) => sum + group.points, 0));
    expect(STORY_STANDING.communityPoints).toBeGreaterThan(0);
  });

  it('sections invites as "All time" ahead of the months, with live totals and card positions', () => {
    const rows = buildContributionListRows(STORY_REVOKED_GROUPS, t, 'en-US', (month) => month, WHOLE);
    const months = rows.flatMap((row) => (row.type === 'month' ? [row] : []));
    expect(months.map((month) => [month.title, month.caption])).toEqual([
      // The invite taken back counts nothing; the section never names a month.
      ['All time', '20 points'],
      ['2026-12', '79 points'],
      // Every November row was taken back: nothing live that month.
      ['2026-11', '0 points'],
    ]);
    expect(groupRows(rows).map((row) => row.position)).toEqual([
      'first',
      'last',
      'first',
      ...Array<string>(4).fill('middle'),
      'last',
      'first',
      'middle',
      'middle',
      'last',
    ]);
  });

  it('words both invite groups and the invite that no longer counts', () => {
    const cameBack = { ...STORY_POPULATED_GROUPS[0]!, kind: 'referralRetention' as const, count: 1, points: 20 };
    const rows = groupRows(
      buildContributionListRows([...STORY_REVOKED_GROUPS.slice(0, 2), cameBack], t, 'en-US', String, WHOLE),
    ).map(({ row }) => [row.title, row.subtitle, row.takenBackLabel]);
    expect(rows).toEqual([
      ['2 climbers you invited started climbing', null, null],
      ['A climber you invited started climbing', 'Invite no longer counts', 'Taken back'],
      ['A climber you invited came back', null, null],
    ]);
  });

  it('gives a month of one row a whole card', () => {
    const rows = buildContributionListRows([STORY_POPULATED_GROUPS[1]!], t, 'en-US', (month) => month, WHOLE);
    expect(groupRows(rows).map((row) => row.position)).toEqual(['only']);
  });

  it('hands a loaded group the same row model when the next page arrives', () => {
    const firstPage = STORY_POPULATED_GROUPS.slice(0, 3);
    const before = groupRows(buildContributionListRows(firstPage, t, 'en-US', String, WHOLE));
    const after = groupRows(
      buildContributionListRows([...firstPage, ...STORY_REVOKED_GROUPS], t, 'en-US', String, WHOLE),
    );
    expect(after.slice(0, 3).map((row) => row.row)).toEqual(before.map((row) => row.row));
    before.forEach((row, index) => expect(after[index]!.row).toBe(row.row));
    // Another language rewords the rows.
    const otherLanguage: Translate = (key, options) => `fr:${t(key, options)}`;
    expect(groupRows(buildContributionListRows(firstPage, otherLanguage, 'fr', String, WHOLE))[0]!.row).not.toBe(
      before[0]!.row,
    );
  });

  it('keeps every list key unique', () => {
    const rows = buildContributionListRows(
      [...STORY_POPULATED_GROUPS, ...STORY_REVOKED_GROUPS.slice(8)],
      t,
      'en-US',
      String,
      WHOLE,
    );
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
  });

  it('totals a month only once every page of it is loaded, and this month from the standing', () => {
    // December 2026 has 79 live points, November 26; invites have 20 all time.
    const firstPage = STORY_POPULATED_GROUPS.slice(0, 3);
    const partial = { ...WHOLE, historyComplete: false };
    expect(monthCaptions(buildContributionListRows(firstPage, t, 'en-US', String, partial))).toEqual([
      // Invite groups come whole on page 1.
      ['All time', '20 points'],
      // Only 25 of December's points are loaded; the standing knows the month's whole total.
      ['2026-12', '79 points'],
    ]);
    // Page 2 stops two groups into November.
    const throughNovember = STORY_POPULATED_GROUPS.slice(0, 9);
    expect(monthCaptions(buildContributionListRows(throughNovember, t, 'en-US', String, partial))).toEqual([
      ['All time', '20 points'],
      ['2026-12', '79 points'],
      // November is cut by the page: no total until it is whole.
      ['2026-11', null],
    ]);
    const lastPage = STORY_POPULATED_GROUPS.slice(9);
    expect(
      monthCaptions(buildContributionListRows([...throughNovember, ...lastPage], t, 'en-US', String, WHOLE)),
    ).toEqual([
      ['All time', '20 points'],
      ['2026-12', '79 points'],
      ['2026-11', '26 points'],
    ]);
  });

  it('totals a past month that a later month follows, even with pages left', () => {
    const olderMonth = { ...STORY_POPULATED_GROUPS[9]!, period: '2026-10-30' };
    const rows = buildContributionListRows([...STORY_POPULATED_GROUPS.slice(0, 9), olderMonth], t, 'en-US', String, {
      ...WHOLE,
      historyComplete: false,
    });
    expect(monthCaptions(rows)).toEqual([
      ['All time', '20 points'],
      ['2026-12', '79 points'],
      ['2026-11', '23 points'],
      ['2026-10', null],
    ]);
  });
});

describe('dates', () => {
  it('drops the year for this year and keeps it for earlier years, in UTC', () => {
    expect(formatHistoryMonth('2026-12', 'en-US', STORY_CONTRIBUTIONS_NOW)).toBe('December');
    expect(formatHistoryMonth('2025-01', 'en-US', STORY_CONTRIBUTIONS_NOW)).toBe('January 2025');
  });

  it("formats a server day, such as an active week's Monday, without shifting it by timezone", () => {
    expect(formatHistoryDay('2026-11-30', 'en-GB')).toBe('30 November');
  });
});

describe('buildContributionsBody', () => {
  it('asks a signed-out climber to sign in, never a spinner', () => {
    expect(buildContributionsBody(bodyInput({ signedOut: true, loading: true }))).toEqual({ kind: 'signedOut' });
  });

  it('shows the offline placard before the spinner', () => {
    expect(buildContributionsBody(bodyInput({ blockedReason: 'offline', loading: true }))).toEqual({
      kind: 'blocked',
      reason: 'offline',
    });
    expect(buildContributionsBody(bodyInput({ loading: true }))).toEqual({ kind: 'loading' });
  });

  it('shows the header and history', () => {
    const body = buildContributionsBody(bodyInput());
    expect(body.kind).toBe('history');
    if (body.kind !== 'history') {
      return;
    }
    expect(body.header.title).toBe('Rung 4');
    expect(body.rows[0]).toMatchObject({ type: 'month', title: 'All time', caption: '20 points' });
    expect(body.rows[2]).toMatchObject({ type: 'month', title: 'December', caption: '79 points' });
  });

  it('leads the empty state with the first rung, and never with an account-age date', () => {
    expect(buildContributionsBody(bodyInput({ standing: STORY_EMPTY_STANDING, groups: [] }))).toEqual({
      kind: 'empty',
      leadLine: 'First rung at 25 points',
    });
  });

  it('keeps a climber with points on their standing when the history reads empty', () => {
    const body = buildContributionsBody(bodyInput({ standing: STORY_STANDING, groups: [] }));
    expect(body.kind).toBe('history');
    if (body.kind !== 'history') {
      return;
    }
    expect(body.header.title).toBe('Rung 4');
    expect(body.rows).toEqual([]);
  });

  it('never names a higher rung as the first one in the empty state', () => {
    const noPoints: ContributionStanding = { ...STORY_EMPTY_STANDING, nextRungAt: 500 };
    expect(buildContributionsBody(bodyInput({ standing: noPoints, groups: [] }))).toEqual({
      kind: 'empty',
      leadLine: 'First rung at 25 points',
    });
  });

  it('shows history whenever there are rows, even below the first rung', () => {
    const body = buildContributionsBody(bodyInput({ standing: STORY_EMPTY_STANDING }));
    expect(body.kind).toBe('history');
  });

  it('reads a null standing (flag turned off) as a fresh start', () => {
    expect(buildContributionsBody(bodyInput({ standing: null, groups: [] }))).toEqual({
      kind: 'empty',
      leadLine: 'First rung at 25 points',
    });
  });
});
