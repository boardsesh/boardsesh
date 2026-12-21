// "Your points" (#8409) as plain data: the standing header, the "All time"
// invites section and the month sections, and the screen's body. The views render what this returns and
// decide nothing. Grouping rules live in @boardsesh/contribution-points
// (history-model.ts); the server already grouped the rows, so this only
// sections and lays them out. Each row's words are contribution-row-model.ts.

import { FIRST_RUNG_AT, groupHistorySections, LIFETIME_PERIOD } from '@boardsesh/contribution-points';
import type { ContributionHistoryGroup, ContributionStanding } from '@boardsesh/graphql/operations';
import type { OfflineQueryReason } from '../../hooks/use-offline-query-state';
import { getCachedDateTimeFormat } from '../../lib/intl-formatter-cache';
import {
  buildContributionRow,
  formatCount,
  pointsTotal,
  type ContributionRowModel,
  type Translate,
} from './contribution-row-model';

/** The standing header above the history (plan 3.3). */
export type ContributionHeaderModel = {
  /** "Rung 4", or "First rung at 25 points" below the first rung. */
  title: string;
  /** "260 points · 340 to Rung 5". */
  progress: string;
  /** 0..1 of the way from this rung's floor to the next. */
  progressFraction: number;
  /** "Climbing 150 · Setting 26 · Help 64 · Invites 20"; Invites only once the server shows invite points. */
  split: string;
  pending: string;
};

export function buildContributionHeader(
  standing: ContributionStanding,
  t: Translate,
  locale: string,
): ContributionHeaderModel {
  const { lifetimePoints, rung, rungFloor, nextRungAt } = standing;
  const floor = rungFloor ?? 0;
  const span = Math.max(nextRungAt - floor, 1);
  // Invite points stay out below 5 counted signups: the server sends 0 for them then.
  const parts = {
    climbing: formatCount(standing.climbingPoints, locale),
    setting: formatCount(standing.settingPoints, locale),
    help: formatCount(standing.helpPoints, locale),
  };
  const split =
    standing.communityPoints > 0
      ? t('standing.split', { ...parts, community: formatCount(standing.communityPoints, locale) })
      : t('standing.splitNoInvites', parts);
  return {
    title: rung == null ? firstRungLine(nextRungAt, t, locale) : t('standing.rung', { rung }),
    progress: t('standing.progress', {
      count: lifetimePoints,
      points: formatCount(lifetimePoints, locale),
      remaining: formatCount(Math.max(nextRungAt - lifetimePoints, 0), locale),
      next: (rung ?? 0) + 1,
    }),
    progressFraction: Math.min(Math.max((lifetimePoints - floor) / span, 0), 1),
    split,
    pending: t('standing.pending'),
  };
}

/** "First rung at 25 points". */
function firstRungLine(firstRungAt: number, t: Translate, locale: string): string {
  return t('standing.firstRung', { count: firstRungAt, points: formatCount(firstRungAt, locale) });
}

export type ContributionCardPosition = 'first' | 'middle' | 'last' | 'only';

/** A FlashList row: a section heading ("All time" or a month), or one history row in its section's card. */
export type ContributionListRow =
  /** `caption` is null while a past month is only partly loaded: a partial total would jump as pages arrive. */
  | { type: 'month'; key: string; title: string; caption: string | null }
  | { type: 'group'; key: string; row: ContributionRowModel; position: ContributionCardPosition };

function cardPosition(index: number, count: number): ContributionCardPosition {
  if (count === 1) {
    return 'only';
  }
  if (index === 0) {
    return 'first';
  }
  return index === count - 1 ? 'last' : 'middle';
}

/**
 * The month heading: "December", with the year once it is not this year's
 * ("December 2025"). UTC, because the periods are server UTC months.
 */
export function formatHistoryMonth(month: string, locale: string, now: Date): string {
  const [year, monthIndex] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, monthIndex - 1, 1));
  const sameYear = year === now.getUTCFullYear();
  return getCachedDateTimeFormat(locale, {
    month: 'long',
    ...(sameYear ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  }).format(date);
}

type CachedRow = { t: Translate; locale: string; row: ContributionRowModel };

/**
 * Each group's row, kept while the group object lives. TanStack keeps loaded
 * groups' identity across page appends and equal refetches, so a new page
 * hands every mounted row the same model and its memo holds. A language
 * change brings a new `t` and rebuilds.
 */
const rowCache = new WeakMap<ContributionHistoryGroup, CachedRow>();

function cachedContributionRow(group: ContributionHistoryGroup, t: Translate, locale: string): ContributionRowModel {
  const cached = rowCache.get(group);
  if (cached && cached.t === t && cached.locale === locale) {
    return cached.row;
  }
  const row = buildContributionRow(group, t, locale);
  rowCache.set(group, { t, locale, row });
  return row;
}

/** What a month heading's total needs beyond the loaded groups. */
export type MonthTotalsInput = {
  /** This UTC month, `YYYY-MM`. */
  currentMonth: string;
  /** The standing's `pointsThisMonth`: this month's whole total, however much of it is loaded. */
  pointsThisMonth: number;
  /** No page left to load: the last loaded month is whole. */
  historyComplete: boolean;
};

/** `YYYY-MM` of a date's UTC month, the key history periods file under. */
export function utcMonthKey(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * A month's live total. Pages stop mid-month, so the loaded groups add up
 * to the whole month only once a later page has started an older month or
 * no page is left. This month reads the standing's total instead.
 */
function monthTotal(month: string, livePoints: number, whole: boolean, totals: MonthTotalsInput): number | null {
  // Invite groups are lifetime groups the server sends whole, first on page 1.
  if (month === LIFETIME_PERIOD) {
    return livePoints;
  }
  if (month === totals.currentMonth) {
    return totals.pointsThisMonth;
  }
  return whole ? livePoints : null;
}

/**
 * Every loaded page's groups as list rows: the invites' "All time" section
 * first (never dated, so an invite never shows a climber's join month), then
 * month by month.
 */
export function buildContributionListRows(
  groups: readonly ContributionHistoryGroup[],
  t: Translate,
  locale: string,
  formatMonth: (month: string) => string,
  totals: MonthTotalsInput,
): ContributionListRow[] {
  const rows: ContributionListRow[] = [];
  const sections = groupHistorySections(groups);
  sections.forEach((section, sectionIndex) => {
    const whole = sectionIndex < sections.length - 1 || totals.historyComplete;
    const points = monthTotal(section.month, section.livePoints, whole, totals);
    rows.push({
      type: 'month',
      key: `month:${section.month}`,
      title: section.month === LIFETIME_PERIOD ? t('period.allTime') : formatMonth(section.month),
      caption: points == null ? null : pointsTotal(points, t, locale),
    });
    section.groups.forEach((group, index) => {
      const row = cachedContributionRow(group, t, locale);
      rows.push({ type: 'group', key: row.key, row, position: cardPosition(index, section.groups.length) });
    });
  });
  return rows;
}

/** What fills the screen under the bar. */
export type ContributionsBody =
  | { kind: 'signedOut' }
  | { kind: 'loading' }
  | { kind: 'blocked'; reason: OfflineQueryReason }
  /** No history yet: the lead line says where the first rung is. */
  | { kind: 'empty'; leadLine: string }
  | { kind: 'history'; header: ContributionHeaderModel; rows: ContributionListRow[] };

export type ContributionsBodyInput = {
  /** Nobody signed in: a deep link, or signing out on the screen. The reads never run. */
  signedOut: boolean;
  /**
   * Why the reads can't produce anything, when one failed or paused with no
   * data: offline, our server, or a plain error. A refetch that fails over
   * loaded data is not blocked, so the loaded screen stays.
   */
  blockedReason: OfflineQueryReason | null;
  loading: boolean;
  /** Null when the server flag went off between opening the screen and reading it. */
  standing: ContributionStanding | null | undefined;
  groups: readonly ContributionHistoryGroup[];
  /** The history has no next page: every loaded month is whole. */
  historyComplete: boolean;
  t: Translate;
  locale: string;
  now: Date;
};

/** Screen A's body: a placard, an empty state (plan 3.4), or the standing and its history. */
export function buildContributionsBody(input: ContributionsBodyInput): ContributionsBody {
  const { signedOut, blockedReason, loading, standing, groups, historyComplete, t, locale, now } = input;
  if (signedOut) {
    return { kind: 'signedOut' };
  }
  if (blockedReason) {
    return { kind: 'blocked', reason: blockedReason };
  }
  if (loading) {
    return { kind: 'loading' };
  }
  // The flag went off: nothing can be earned yet, so it reads as a fresh start.
  if (!standing) {
    return { kind: 'empty', leadLine: firstRungLine(FIRST_RUNG_AT, t, locale) };
  }
  // Rows always win: a climber below the first rung with history sees it (plan 3.4).
  // A climber with points keeps their standing even when the history reads
  // empty (the flag went off between the two reads): "No points yet" would be false.
  if (groups.length === 0 && standing.lifetimePoints === 0) {
    return { kind: 'empty', leadLine: firstRungLine(FIRST_RUNG_AT, t, locale) };
  }
  const totals: MonthTotalsInput = {
    currentMonth: utcMonthKey(now),
    pointsThisMonth: standing.pointsThisMonth,
    historyComplete,
  };
  return {
    kind: 'history',
    header: buildContributionHeader(standing, t, locale),
    rows: buildContributionListRows(groups, t, locale, (month) => formatHistoryMonth(month, locale, now), totals),
  };
}
