// "Your points" (#8409) as plain data: the standing header, the month
// sections and each history row's words, art and accessibility label. The
// views render what this returns and decide nothing. Grouping rules live in
// @boardsesh/contribution-points (history-model.ts); the server already
// grouped the rows, so this only sections, words and lays them out.

import { formatBoardDisplayName } from '@boardsesh/board-config';
import {
  FIRST_RUNG_AT,
  groupHistorySections,
  historyCopyKeyFor,
  type HistoryCopyKey,
} from '@boardsesh/contribution-points';
import type { ContributionHistoryGroup, ContributionStanding } from '@boardsesh/graphql/operations';
import type { OfflineQueryReason } from '../../hooks/use-offline-query-state';
import { getCachedDateTimeFormat, getCachedNumberFormat } from '../../lib/intl-formatter-cache';
import { getBoardConfigForClimb, type PlaylistBoardConfig } from '../../lib/playlists/board-details-for-playlist';
import type { IconName } from '../icon-map';

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** A count in the climber's locale ("3,500"). Plural keys get it as a named value and the raw number as `count`. */
function formatCount(value: number, locale: string): string {
  return getCachedNumberFormat(locale).format(value);
}

/** The standing header above the history (plan 3.3). */
export type ContributionHeaderModel = {
  /** "Rung 4", or "First rung at 10 points" below the first rung. */
  title: string;
  /** "260 points · 340 to Rung 5". */
  progress: string;
  /** 0..1 of the way from this rung's floor to the next. */
  progressFraction: number;
  /** "Setting 176 · Help 64 · Invites 20"; Invites only once invite points count. */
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
  const setting = formatCount(standing.settingPoints, locale);
  const help = formatCount(standing.helpPoints, locale);
  const split =
    standing.communityPoints > 0
      ? t('standing.split', { setting, help, community: formatCount(standing.communityPoints, locale) })
      : t('standing.splitNoInvites', { setting, help });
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

/** "First rung at 10 points". */
function firstRungLine(firstRungAt: number, t: Translate, locale: string): string {
  return t('standing.firstRung', { count: firstRungAt, points: formatCount(firstRungAt, locale) });
}

/** Which body Screen A shows (plan 3.4). Rows always win: a climber below 10 points with history sees it. */
export type ContributionScreenState =
  | { kind: 'history' }
  | { kind: 'empty'; firstRungAt: number }
  | { kind: 'ageGated'; firstRungAt: number; pointsStartOn: string };

export function contributionScreenState(standing: ContributionStanding, groupCount: number): ContributionScreenState {
  if (groupCount > 0) {
    return { kind: 'history' };
  }
  if (standing.pointsStartOn) {
    return { kind: 'ageGated', firstRungAt: standing.nextRungAt, pointsStartOn: standing.pointsStartOn };
  }
  return { kind: 'empty', firstRungAt: standing.nextRungAt };
}

export type ContributionRowArt =
  | {
      kind: 'climb';
      climbUuid: string;
      frames: string;
      boardConfig: PlaylistBoardConfig;
    }
  | { kind: 'glyph'; icon: IconName };

/** One history row, worded. */
export type ContributionRowModel = {
  key: string;
  title: string;
  subtitle: string | null;
  art: ContributionRowArt;
  revoked: boolean;
  /** "+12", or the dash on a revoked row. */
  pointsLabel: string;
  /** The group's points, live or taken back. */
  points: number;
  /** "Taken back", only on revoked rows. */
  takenBackLabel: string | null;
  accessibilityLabel: string;
  /** Where the row opens, when its one climb is readable and its angle known. */
  open: { climbUuid: string; boardType: string; angle: number; boardConfig: PlaylistBoardConfig } | null;
};

/** The dash a revoked row shows in place of its points. Not a strikethrough (plan 3.3). */
export const REVOKED_POINTS_DASH = '—';

const GLYPHS: Record<ContributionHistoryGroup['kind'], IconName> = {
  sends: 'boards',
  firstBeta: 'boards',
  ratings: 'star.fill',
  referral: 'people',
};

function climbName(group: ContributionHistoryGroup, t: Translate): string {
  return group.climb?.name?.trim() || t('row.unreadableClimb');
}

function pointsTotal(points: number, t: Translate, locale: string): string {
  return t('month.total', { count: points, points: formatCount(points, locale) });
}

function boardAngle(group: ContributionHistoryGroup, t: Translate): string | null {
  const boardType = group.boardType ?? group.climb?.boardType ?? null;
  if (!boardType) {
    return null;
  }
  const board = formatBoardDisplayName(boardType);
  return group.angle == null ? board : t('row.boardAngle', { board, angle: group.angle });
}

function titleFor(group: ContributionHistoryGroup, copyKey: HistoryCopyKey, t: Translate, locale: string): string {
  const shownCount = formatCount(group.count, locale);
  switch (copyKey) {
    case 'row.sends':
      return climbName(group, t);
    case 'row.firstBeta':
      return t('row.firstBeta', { climb: climbName(group, t) });
    case 'row.ratings':
      // One climb is a different sentence, not a plural form: zh has no "one" form to carry it.
      if (group.count === 1) {
        return group.climb ? t('row.ratingsOne', { climb: climbName(group, t) }) : t('row.ratingsHidden');
      }
      return t('row.ratings', { count: group.count, climbs: shownCount });
    case 'row.referral':
      return t('row.referral', { count: group.count, climbers: shownCount });
    case 'row.corrected':
      return t('row.corrected', { count: group.count, sends: shownCount });
    case 'row.unreadableClimb':
      return t('row.unreadableClimb');
  }
}

/** A live row's detail line, or the reason a revoked one was taken back. */
function subtitleFor(
  group: ContributionHistoryGroup,
  copyKey: HistoryCopyKey,
  t: Translate,
  locale: string,
): string | null {
  if (group.revoked) {
    // "Corrected · 14 sends" already says why in its title.
    return copyKey === 'row.corrected' || !group.revokeReason ? null : t(`reason.${group.revokeReason}`);
  }
  switch (group.kind) {
    case 'sends':
      return [t('row.sends', { count: group.count, sends: formatCount(group.count, locale) }), boardAngle(group, t)]
        .filter(Boolean)
        .join(' · ');
    case 'firstBeta':
      return boardAngle(group, t);
    default:
      return null;
  }
}

function artFor(group: ContributionHistoryGroup, copyKey: HistoryCopyKey): ContributionRowArt {
  const climb = group.climb;
  // Ratings keep their star tile even on one climb: the row is about your stars, not the climb.
  const showsClimb = copyKey === 'row.sends' || copyKey === 'row.firstBeta';
  if (showsClimb && climb?.frames) {
    const boardConfig = getBoardConfigForClimb(climb.boardType, climb.layoutId, null);
    if (boardConfig) {
      return { kind: 'climb', climbUuid: climb.uuid, frames: climb.frames, boardConfig };
    }
  }
  return { kind: 'glyph', icon: copyKey === 'row.corrected' ? 'tick' : GLYPHS[group.kind] };
}

export function groupRowKey(group: ContributionHistoryGroup): string {
  return [
    group.period,
    group.kind,
    group.climb?.uuid ?? '',
    group.revoked ? 'revoked' : 'live',
    group.revokeReason ?? '',
  ]
    .join('|')
    .concat(group.unreadableClimb ? '|unreadable' : '');
}

/** A row opens its climb when it draws one and every row in it shares one angle. */
function openTarget(group: ContributionHistoryGroup, art: ContributionRowArt): ContributionRowModel['open'] {
  if (art.kind !== 'climb' || !group.climb || group.angle == null) {
    return null;
  }
  return {
    climbUuid: art.climbUuid,
    boardType: group.climb.boardType,
    angle: group.angle,
    boardConfig: art.boardConfig,
  };
}

export function buildContributionRow(
  group: ContributionHistoryGroup,
  t: Translate,
  locale: string,
): ContributionRowModel {
  const copyKey = historyCopyKeyFor({
    kindGroup: group.kind,
    revoked: group.revoked,
    reason: group.revokeReason ?? null,
    unreadableClimb: group.unreadableClimb,
  });
  const title = titleFor(group, copyKey, t, locale);
  const subtitle = subtitleFor(group, copyKey, t, locale);
  const art = artFor(group, copyKey);
  const reason = group.revokeReason ? t(`reason.${group.revokeReason}`) : '';
  const points = formatCount(group.points, locale);
  const accessibilityLabel = group.revoked
    ? [title, t('row.takenBackA11y', { count: group.points, points, reason })].join(', ')
    : [title, subtitle, pointsTotal(group.points, t, locale)].filter(Boolean).join(', ');
  return {
    key: groupRowKey(group),
    title,
    subtitle,
    art,
    revoked: group.revoked,
    pointsLabel: group.revoked ? REVOKED_POINTS_DASH : t('row.points', { points }),
    points: group.points,
    takenBackLabel: group.revoked ? t('row.takenBack') : null,
    accessibilityLabel,
    open: openTarget(group, art),
  };
}

export type ContributionCardPosition = 'first' | 'middle' | 'last' | 'only';

/** A FlashList row: a month heading, or one history row in its month's card. */
export type ContributionListRow =
  | { type: 'month'; key: string; title: string; caption: string }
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

/** Every loaded page's groups as list rows, month by month. */
export function buildContributionListRows(
  groups: readonly ContributionHistoryGroup[],
  t: Translate,
  locale: string,
  formatMonth: (month: string) => string,
): ContributionListRow[] {
  const rows: ContributionListRow[] = [];
  for (const section of groupHistorySections(groups)) {
    rows.push({
      type: 'month',
      key: `month:${section.month}`,
      title: formatMonth(section.month),
      caption: pointsTotal(section.livePoints, t, locale),
    });
    section.groups.forEach((group, index) => {
      const row = cachedContributionRow(group, t, locale);
      rows.push({ type: 'group', key: row.key, row, position: cardPosition(index, section.groups.length) });
    });
  }
  return rows;
}

/** "4 January": the day points start, from the server's UTC `YYYY-MM-DD`. */
export function formatPointsStartOn(pointsStartOn: string, locale: string): string {
  const [year, month, day] = pointsStartOn.split('-').map(Number);
  return getCachedDateTimeFormat(locale, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year, month - 1, day)),
  );
}

/** What fills the screen under the bar. */
export type ContributionsBody =
  | { kind: 'signedOut' }
  | { kind: 'loading' }
  | { kind: 'blocked'; reason: OfflineQueryReason }
  /** No history yet: the lead line says where the first rung is, or when points start. */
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
  t: Translate;
  locale: string;
  now: Date;
};

/** Screen A's body: a placard, an empty state (plan 3.4), or the standing and its history. */
export function buildContributionsBody(input: ContributionsBodyInput): ContributionsBody {
  const { signedOut, blockedReason, loading, standing, groups, t, locale, now } = input;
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
  const state = contributionScreenState(standing, groups.length);
  switch (state.kind) {
    case 'history':
      return {
        kind: 'history',
        header: buildContributionHeader(standing, t, locale),
        rows: buildContributionListRows(groups, t, locale, (month) => formatHistoryMonth(month, locale, now)),
      };
    case 'ageGated':
      return { kind: 'empty', leadLine: t('ageGate', { date: formatPointsStartOn(state.pointsStartOn, locale) }) };
    case 'empty':
      return { kind: 'empty', leadLine: firstRungLine(state.firstRungAt, t, locale) };
  }
}
