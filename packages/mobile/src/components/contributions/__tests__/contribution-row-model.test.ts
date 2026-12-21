// One "Your points" history row (#8409), worded through the real English
// catalog so the plurals, the kind lines and the revoked labels read as a
// climber sees them. One case per kind group the server sends.
import i18next from 'i18next';
import { beforeAll, describe, expect, it } from 'vitest';
import deContributions from '@boardsesh/i18n/locales/de/contributions.json';
import enContributions from '@boardsesh/i18n/locales/en-US/contributions.json';
import zhContributions from '@boardsesh/i18n/locales/zh-CN/contributions.json';
import type { ContributionHistoryGroup } from '@boardsesh/graphql/operations';
import { STORY_POPULATED_GROUPS, STORY_REVOKED_GROUPS } from '../../../dev/fixtures/contributions';
import { REVOKED_POINTS_DASH, buildContributionRow, type Translate } from '../contribution-row-model';

let t: Translate;
let tZh: Translate;
let tDe: Translate;

beforeAll(async () => {
  const instance = i18next.createInstance();
  await instance.init({
    lng: 'en-US',
    resources: {
      'en-US': { contributions: enContributions },
      'zh-CN': { contributions: zhContributions },
      de: { contributions: deContributions },
    },
    ns: ['contributions'],
    defaultNS: 'contributions',
    interpolation: { escapeValue: false },
  });
  t = (key, options) => instance.t(key, options);
  const zh = instance.getFixedT('zh-CN', 'contributions');
  tZh = (key, options) => zh(key, options);
  const de = instance.getFixedT('de', 'contributions');
  tDe = (key, options) => de(key, options);
});

function group(overrides: Partial<ContributionHistoryGroup> & Pick<ContributionHistoryGroup, 'period' | 'kind'>) {
  return {
    periodKind: 'day',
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

function populated(kind: ContributionHistoryGroup['kind'], count?: number): ContributionHistoryGroup {
  const found = STORY_POPULATED_GROUPS.find(
    (candidate) => candidate.kind === kind && (count === undefined || candidate.count === count),
  );
  if (!found) {
    throw new Error(`no ${kind} fixture`);
  }
  return found;
}

function row(source: ContributionHistoryGroup) {
  return buildContributionRow(source, t, 'en-US');
}

describe('your own climbing', () => {
  it('words an active week by its Monday, with the calendar tile', () => {
    const week = row(populated('activeWeek'));
    expect(week.title).toBe('A week on the wall');
    expect(week.subtitle).toBe('Week of December 14');
    expect(week.art).toEqual({ kind: 'glyph', icon: 'calendar' });
    expect(week.open).toBeNull();
  });

  it('shows one first send as its climb, and opens it', () => {
    const send = row(populated('firstSends', 1));
    expect(send.title).toBe('Crimpy Boi');
    expect(send.subtitle).toBe('First send · Kilter 40°');
    expect(send.art.kind).toBe('climb');
    expect(send.open).toMatchObject({ boardType: 'kilter', angle: 40 });
    expect(send.accessibilityLabel).toBe('Crimpy Boi, First send · Kilter 40°, 5 points');
    expect(send.takenBackLabel).toBeNull();
  });

  it('words a first send in German as topping it, never as the first ascent (Erstbegehung)', () => {
    expect(buildContributionRow(populated('firstSends', 1), tDe, 'de').subtitle).toBe(
      'Zum ersten Mal getoppt · Kilter 40°',
    );
    expect(buildContributionRow(populated('firstSends', 4), tDe, 'de').title).toBe('4 Boulder zum ersten Mal getoppt');
  });

  it('counts first sends over several climbs, with no link', () => {
    const sends = row(populated('firstSends', 4));
    expect(sends.title).toBe('4 first sends');
    expect(sends.subtitle).toBe('Kilter 40°');
    expect(sends.art).toEqual({ kind: 'glyph', icon: 'tick' });
    expect(sends.open).toBeNull();
  });

  it('names a first send on a climb you can no longer read "A climb"', () => {
    const hidden = row(group({ period: '2026-12-01', kind: 'firstSends', unreadableClimb: true, boardType: 'kilter' }));
    expect(hidden.title).toBe('A climb');
    expect(hidden.subtitle).toBe('First send · Kilter');
    expect(hidden.art.kind).toBe('glyph');
  });

  it('keeps the flame tile on the strength bonus, even on one climb', () => {
    expect(row(populated('strength')).title).toBe('Strength bonus on 3 climbs');
    const one = row(group({ period: '2026-12-01', kind: 'strength', climb: populated('firstSends', 1).climb }));
    expect(one.title).toBe('Strength bonus on Crimpy Boi');
    expect(one.art).toEqual({ kind: 'glyph', icon: 'flame' });
    expect(row(group({ period: '2026-12-01', kind: 'strength' })).title).toBe('Strength bonus on a climb');
  });
});

describe('help', () => {
  it('words star and grade ratings apart, each with its own tile', () => {
    const stars = row(populated('ratingQuality'));
    expect(stars.title).toBe('Your stars on 4 climbs');
    expect(stars.art).toEqual({ kind: 'glyph', icon: 'star.fill' });
    const grade = row(populated('ratingGrade'));
    expect(grade.title).toBe('Your grade on Crimpy Boi');
    expect(grade.subtitle).toBe('Kilter 40°');
    expect(grade.art).toEqual({ kind: 'glyph', icon: 'chart.bar' });
    expect(grade.open).toBeNull();
    expect(row(group({ period: '2026-12-01', kind: 'ratingGrade', count: 2 })).title).toBe('Your grades on 2 climbs');
    expect(row(group({ period: '2026-12-01', kind: 'ratingQuality' })).title).toBe('Your stars on a climb');
  });

  it('names the one rated climb in Chinese too, which has no singular plural form', () => {
    expect(buildContributionRow(populated('ratingGrade'), tZh, 'zh-CN').title).toBe('你给 Crimpy Boi 的难度评分');
  });

  it('says which of the three beta kinds a video earned', () => {
    const wanted = row(populated('betaWanted'));
    expect(wanted.title).toBe('Slab Daddy');
    expect(wanted.subtitle).toBe('First beta on a busy climb · Kilter 35°');
    expect(wanted.art.kind).toBe('climb');
    const base = { period: '2026-12-01', climb: populated('betaWanted').climb, boardType: 'kilter' };
    expect(row(group({ ...base, kind: 'betaFirst' })).subtitle).toBe('First beta · Kilter');
    expect(row(group({ ...base, kind: 'betaAlternative' })).subtitle).toBe('Another beta video · Kilter');
  });

  it('counts the videos when one climb earned beta points twice that day', () => {
    const base = { period: '2026-12-01', climb: populated('betaWanted').climb, boardType: 'kilter' };
    const two = row(group({ ...base, kind: 'betaAlternative', count: 2, points: 20 }));
    expect(two.subtitle).toBe('2 more beta videos · Kilter');
    expect(two.accessibilityLabel).toBe('Slab Daddy, 2 more beta videos · Kilter, 20 points');
    expect(row(group({ ...base, kind: 'betaFirst', count: 2 })).subtitle).toBe('2 first beta videos · Kilter');
    expect(row(group({ ...base, kind: 'betaWanted', count: 3 })).subtitle).toBe(
      '3 first beta videos on a busy climb · Kilter',
    );
  });
});

describe('setting and invites', () => {
  it('counts the early and later sends of your climb', () => {
    const early = row(populated('settingEarly'));
    expect(early.title).toBe('Undercling Ave');
    expect(early.subtitle).toBe('5 early sends · Kilter 40°');
    expect(early.art.kind).toBe('climb');
    const later = row(populated('settingLater'));
    expect(later.title).toBe('A climb');
    expect(later.subtitle).toBe('8 sends · Kilter 45°');
    expect(later.art).toEqual({ kind: 'glyph', icon: 'boards' });
    expect(later.open).toBeNull();
  });

  it('words both invite milestones with the people tile', () => {
    const started = row(populated('referralActivation'));
    expect(started.title).toBe('2 climbers you invited started climbing');
    expect(started.subtitle).toBeNull();
    expect(started.art).toEqual({ kind: 'glyph', icon: 'people' });
    const back = row(group({ period: '2026-12', periodKind: 'month', kind: 'referralRetention', points: 20 }));
    expect(back.title).toBe('A climber you invited came back');
  });

  it('formats the counts and points on a row for the locale', () => {
    const big = row({ ...populated('settingLater'), count: 1200, points: 1200 });
    expect(big.subtitle).toBe('1,200 sends · Kilter 45°');
    expect(big.pointsLabel).toBe('+1,200');
  });
});

describe('taken back', () => {
  it('shows a revoked row as a dash with the reason, and says both out loud', () => {
    const revoked = row(STORY_REVOKED_GROUPS[7]!);
    expect(revoked.revoked).toBe(true);
    expect(revoked.pointsLabel).toBe(REVOKED_POINTS_DASH);
    expect(revoked.points).toBe(20);
    expect(revoked.takenBackLabel).toBe('Taken back');
    expect(revoked.subtitle).toBe('First beta · Climb hidden');
    expect(revoked.accessibilityLabel).toBe('Undercling Ave, First beta, 20 points, taken back. Climb hidden');
  });

  it('keeps what each revoked row on one climb earned, so two of them read apart', () => {
    const climb = populated('firstSends', 1).climb;
    const taken = {
      period: '2026-12-03',
      climb,
      boardType: 'kilter',
      revoked: true,
      revokeReason: 'climbHidden',
    } as const;
    const send = row(group({ ...taken, kind: 'firstSends', points: 5 }));
    const beta = row(group({ ...taken, kind: 'betaFirst', points: 20 }));
    expect(send.subtitle).toBe('First send · Climb hidden');
    expect(beta.subtitle).toBe('First beta · Climb hidden');
    expect(beta.accessibilityLabel).toBe('Crimpy Boi, First beta, 20 points, taken back. Climb hidden');
  });

  it('keeps the week on a revoked active week', () => {
    const week = (period: string) =>
      row(
        group({
          period,
          periodKind: 'week',
          kind: 'activeWeek',
          points: 5,
          revoked: true,
          revokeReason: 'sendDeleted',
        }),
      );
    expect(week('2026-12-07').subtitle).toBe('Week of December 7 · Send deleted');
    expect(week('2026-12-14').accessibilityLabel).toBe(
      'A week on the wall, Week of December 14, 5 points, taken back. Send deleted',
    );
  });

  it('collapses a setting correction into one row whose title says why', () => {
    const corrected = row(STORY_REVOKED_GROUPS[8]!);
    expect(corrected.title).toBe('Corrected · 10 sends');
    expect(corrected.subtitle).toBeNull();
    expect(corrected.art).toEqual({ kind: 'glyph', icon: 'boards' });
    expect(corrected.accessibilityLabel).toBe('Corrected · 10 sends, 30 points, taken back. Corrected');
  });

  it('uses the singular for one point taken back', () => {
    const one = row(
      group({ period: '2026-11-01', kind: 'ratingQuality', points: 1, revoked: true, revokeReason: 'sendPrivate' }),
    );
    expect(one.accessibilityLabel).toBe('Your stars on a climb, 1 point, taken back. Send made private');
  });

  it('keys a revoked group apart from the live group it came from', () => {
    const live = row(populated('firstSends', 1));
    const revoked = row({ ...populated('firstSends', 1), revoked: true, revokeReason: 'sendDeleted' });
    expect(live.key).not.toBe(revoked.key);
  });
});
