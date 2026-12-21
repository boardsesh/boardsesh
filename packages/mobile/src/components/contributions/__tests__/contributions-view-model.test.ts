// "Your points" view model (#8409), worded through the real English catalog so
// the plurals, the split line and the revoked labels read as a climber sees them.
import i18next from 'i18next';
import { beforeAll, describe, expect, it } from 'vitest';
import enContributions from '@boardsesh/i18n/locales/en-US/contributions.json';
import type { ContributionHistoryGroup, ContributionStanding } from '@boardsesh/graphql/operations';
import {
  STORY_AGE_GATED_STANDING,
  STORY_CONTRIBUTIONS_NOW,
  STORY_EMPTY_STANDING,
  STORY_POPULATED_GROUPS,
  STORY_REVOKED_GROUPS,
  STORY_STANDING,
} from '../../../dev/fixtures/contributions';
import {
  REVOKED_POINTS_DASH,
  buildContributionHeader,
  buildContributionListRows,
  buildContributionRow,
  buildContributionsBody,
  contributionScreenState,
  formatHistoryMonth,
  formatPointsStartOn,
  type ContributionListRow,
  type ContributionsBodyInput,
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

function group(overrides: Partial<ContributionHistoryGroup> & Pick<ContributionHistoryGroup, 'period' | 'kind'>) {
  return {
    climb: null,
    unreadableClimb: false,
    boardType: null,
    angle: null,
    count: 1,
    points: 0,
    revoked: false,
    revokeReason: null,
    ...overrides,
  } satisfies ContributionHistoryGroup;
}

function bodyInput(overrides: Partial<ContributionsBodyInput> = {}): ContributionsBodyInput {
  return {
    blockedReason: null,
    loading: false,
    failed: false,
    standing: STORY_STANDING,
    groups: STORY_POPULATED_GROUPS,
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
  it('reads the rung, the progress to the next one and the three-way split', () => {
    const header = buildContributionHeader(STORY_STANDING, t);
    expect(header.title).toBe('Rung 4');
    expect(header.progress).toBe('260 points · 340 to Rung 5');
    expect(header.split).toBe('Setting 176 · Help 64 · Invites 20');
    expect(header.pending).toBe('New points show up within a few minutes.');
    // (260 - 250) / (600 - 250)
    expect(header.progressFraction).toBeCloseTo(10 / 350);
  });

  it('leaves Invites out until invite points count', () => {
    const header = buildContributionHeader({ ...STORY_STANDING, communityPoints: 0 }, t);
    expect(header.split).toBe('Setting 176 · Help 64');
  });

  it('names the first rung below 10 points, with no rung 0', () => {
    const standing: ContributionStanding = { ...STORY_EMPTY_STANDING, lifetimePoints: 4, settingPoints: 4 };
    const header = buildContributionHeader(standing, t);
    expect(header.title).toBe('First rung at 10 points');
    expect(header.progress).toBe('4 points · 6 to Rung 1');
    expect(header.progressFraction).toBeCloseTo(0.4);
  });

  it('keeps the track between empty and full', () => {
    expect(buildContributionHeader({ ...STORY_STANDING, lifetimePoints: 900 }, t).progressFraction).toBe(1);
    expect(buildContributionHeader({ ...STORY_STANDING, lifetimePoints: 900 }, t).progress).toContain('0 to Rung 5');
  });
});

describe('contributionScreenState', () => {
  it('shows history whenever there are rows, even below the first rung', () => {
    expect(contributionScreenState(STORY_EMPTY_STANDING, 2)).toEqual({ kind: 'history' });
  });

  it('is age-gated with the start date while the account is under 14 days old', () => {
    expect(contributionScreenState(STORY_AGE_GATED_STANDING, 0)).toEqual({
      kind: 'ageGated',
      firstRungAt: 10,
      pointsStartOn: '2027-01-04',
    });
  });

  it('is empty once the account is old enough but nothing is earned', () => {
    expect(contributionScreenState(STORY_EMPTY_STANDING, 0)).toEqual({ kind: 'empty', firstRungAt: 10 });
  });
});

describe('buildContributionRow', () => {
  it('words a send group with its climb, sends, board and angle, and opens the climb', () => {
    const row = buildContributionRow(STORY_POPULATED_GROUPS[0]!, t);
    expect(row.title).toBe('Crimpy Boi');
    expect(row.subtitle).toBe('3 sends · Kilter 40°');
    expect(row.pointsLabel).toBe('+12');
    expect(row.art.kind).toBe('climb');
    expect(row.open).toMatchObject({ boardType: 'kilter', angle: 40 });
    expect(row.accessibilityLabel).toBe('Crimpy Boi, 3 sends · Kilter 40°, 12 points');
    expect(row.takenBackLabel).toBeNull();
  });

  it('does not open a climb whose rows span several angles', () => {
    const row = buildContributionRow({ ...STORY_POPULATED_GROUPS[0]!, angle: null }, t);
    expect(row.subtitle).toBe('3 sends · Kilter');
    expect(row.open).toBeNull();
  });

  it('keeps the star tile on a rating group, even on one climb', () => {
    const many = buildContributionRow(group({ period: '2026-12-10', kind: 'ratings', count: 4, points: 6 }), t);
    expect(many.title).toBe('Your stars on 4 climbs');
    expect(many.art).toEqual({ kind: 'glyph', icon: 'star.fill' });
    const one = buildContributionRow(STORY_POPULATED_GROUPS[6]!, t);
    expect(one.title).toBe('Your stars on Crimpy Boi');
    expect(one.art).toEqual({ kind: 'glyph', icon: 'star.fill' });
    expect(one.open).toBeNull();
    const hidden = buildContributionRow(group({ period: '2026-12-10', kind: 'ratings', points: 2 }), t);
    expect(hidden.title).toBe('Your stars on a climb');
  });

  it('gives the invite month row the people tile', () => {
    const row = buildContributionRow(group({ period: '2026-12', kind: 'referral', count: 2, points: 20 }), t);
    expect(row.title).toBe('2 climbers you invited started helping');
    expect(row.art).toEqual({ kind: 'glyph', icon: 'people' });
  });

  it('names a climb you can no longer read "A climb", with no art and no link', () => {
    const row = buildContributionRow(STORY_POPULATED_GROUPS[5]!, t);
    expect(row.title).toBe('A climb');
    expect(row.art.kind).toBe('glyph');
    expect(row.open).toBeNull();
  });

  it('shows a revoked row as a dash with the reason, and says both out loud', () => {
    const row = buildContributionRow(STORY_REVOKED_GROUPS[4]!, t);
    expect(row.revoked).toBe(true);
    expect(row.pointsLabel).toBe(REVOKED_POINTS_DASH);
    expect(row.points).toBe(12);
    expect(row.takenBackLabel).toBe('Taken back');
    expect(row.subtitle).toBe('Climb hidden');
    expect(row.accessibilityLabel).toBe('Undercling Ave, 12 points, taken back. Climb hidden');
  });

  it('collapses a correction into one row whose title says why', () => {
    const row = buildContributionRow(STORY_REVOKED_GROUPS[5]!, t);
    expect(row.title).toBe('Corrected · 14 sends');
    expect(row.subtitle).toBeNull();
    expect(row.art).toEqual({ kind: 'glyph', icon: 'tick' });
    expect(row.accessibilityLabel).toBe('Corrected · 14 sends, 28 points, taken back. Corrected');
  });

  it('uses the singular for one point taken back', () => {
    const row = buildContributionRow(
      group({ period: '2026-11-01', kind: 'ratings', points: 1, revoked: true, revokeReason: 'sendPrivate' }),
      t,
    );
    expect(row.accessibilityLabel).toBe('Your stars on a climb, 1 point, taken back. Send made private');
  });

  it('keys a revoked group apart from the live group it came from', () => {
    const live = buildContributionRow(STORY_POPULATED_GROUPS[0]!, t);
    const revoked = buildContributionRow(
      { ...STORY_POPULATED_GROUPS[0]!, revoked: true, revokeReason: 'sendDeleted' },
      t,
    );
    expect(live.key).not.toBe(revoked.key);
  });
});

describe('buildContributionListRows', () => {
  it('sections by month with live totals and card positions', () => {
    const rows = buildContributionListRows(STORY_REVOKED_GROUPS, t, (month) => month);
    const months = rows.flatMap((row) => (row.type === 'month' ? [row] : []));
    expect(months.map((month) => [month.title, month.caption])).toEqual([
      ['2026-12', '48 points'],
      // Every November row was taken back: nothing live that month.
      ['2026-11', '0 points'],
    ]);
    expect(groupRows(rows).map((row) => row.position)).toEqual([
      'first',
      'middle',
      'middle',
      'last',
      'first',
      'middle',
      'middle',
      'last',
    ]);
  });

  it('gives a month of one row a whole card', () => {
    const rows = buildContributionListRows([STORY_POPULATED_GROUPS[0]!], t, (month) => month);
    expect(groupRows(rows).map((row) => row.position)).toEqual(['only']);
  });

  it('keeps every list key unique', () => {
    const rows = buildContributionListRows([...STORY_POPULATED_GROUPS, ...STORY_REVOKED_GROUPS.slice(4)], t, String);
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
  });
});

describe('dates', () => {
  it('drops the year for this year and keeps it for earlier years, in UTC', () => {
    expect(formatHistoryMonth('2026-12', 'en-US', STORY_CONTRIBUTIONS_NOW)).toBe('December');
    expect(formatHistoryMonth('2025-01', 'en-US', STORY_CONTRIBUTIONS_NOW)).toBe('January 2025');
  });

  it('formats the day points start without shifting it by timezone', () => {
    expect(formatPointsStartOn('2027-01-04', 'en-GB')).toBe('4 January');
  });
});

describe('buildContributionsBody', () => {
  it('shows the offline placard before anything else', () => {
    expect(buildContributionsBody(bodyInput({ blockedReason: 'offline', loading: true, failed: true }))).toEqual({
      kind: 'blocked',
      reason: 'offline',
    });
  });

  it('shows loading, then an error', () => {
    expect(buildContributionsBody(bodyInput({ loading: true, failed: true }))).toEqual({ kind: 'loading' });
    expect(buildContributionsBody(bodyInput({ failed: true }))).toEqual({ kind: 'error' });
  });

  it('shows the header and history', () => {
    const body = buildContributionsBody(bodyInput());
    expect(body.kind).toBe('history');
    if (body.kind !== 'history') {
      return;
    }
    expect(body.header.title).toBe('Rung 4');
    expect(body.rows[0]).toMatchObject({ type: 'month', title: 'December', caption: '48 points' });
  });

  it('leads the empty state with the first rung under 10 points', () => {
    expect(buildContributionsBody(bodyInput({ standing: STORY_EMPTY_STANDING, groups: [] }))).toEqual({
      kind: 'empty',
      leadLine: 'First rung at 10 points',
    });
  });

  it('leads the age-gated empty state with the start date', () => {
    const body = buildContributionsBody(bodyInput({ standing: STORY_AGE_GATED_STANDING, groups: [], locale: 'en-GB' }));
    expect(body).toEqual({ kind: 'empty', leadLine: 'Points start on 4 January, 14 days after you joined.' });
  });

  it('reads a null standing (flag turned off) as a fresh start', () => {
    expect(buildContributionsBody(bodyInput({ standing: null, groups: [] }))).toEqual({
      kind: 'empty',
      leadLine: 'First rung at 10 points',
    });
  });
});
