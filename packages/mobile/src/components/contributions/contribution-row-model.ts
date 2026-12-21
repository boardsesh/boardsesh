// One "Your points" history row (#8409) as plain data: its words, art, points
// and accessibility label. The server already grouped the rows by period,
// climb and kind (history-model.ts in @boardsesh/contribution-points); this
// only words one group. Rows about one climb (a first send, beta, setting)
// show the climb; rows over several climbs or about you show a glyph tile.

import { formatBoardDisplayName } from '@boardsesh/board-config';
import { historyCopyKeyFor, type HistoryCopyKey } from '@boardsesh/contribution-points';
import type { ContributionHistoryGroup } from '@boardsesh/graphql/operations';
import { getCachedDateTimeFormat, getCachedNumberFormat } from '../../lib/intl-formatter-cache';
import { getBoardConfigForClimb, type PlaylistBoardConfig } from '../../lib/playlists/board-details-for-playlist';
import type { IconName } from '../icon-map';

export type Translate = (key: string, options?: Record<string, unknown>) => string;

/** A count in the climber's locale ("3,500"). Plural keys get it as a named value and the raw number as `count`. */
export function formatCount(value: number, locale: string): string {
  return getCachedNumberFormat(locale).format(value);
}

/** "12 points": a month's live total, or a row's points in its accessibility label. */
export function pointsTotal(points: number, t: Translate, locale: string): string {
  return t('month.total', { count: points, points: formatCount(points, locale) });
}

/** "30 November": a server UTC `YYYY-MM-DD`, without shifting it by timezone. */
export function formatHistoryDay(day: string, locale: string): string {
  const [year, month, date] = day.split('-').map(Number);
  return getCachedDateTimeFormat(locale, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year, month - 1, date)),
  );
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

type KindGroup = ContributionHistoryGroup['kind'];

const GLYPHS: Record<KindGroup, IconName> = {
  activeWeek: 'calendar',
  firstSends: 'tick',
  strength: 'flame',
  ratingQuality: 'star.fill',
  ratingGrade: 'chart.bar',
  betaFirst: 'video',
  betaWanted: 'video',
  betaAlternative: 'video',
  settingEarly: 'boards',
  settingLater: 'boards',
  referralActivation: 'people',
  referralRetention: 'people',
};

/** Groups whose row is about one climb: its name is the title and its art the tile. */
const CLIMB_ROW_KINDS: ReadonlySet<KindGroup> = new Set([
  'firstSends',
  'betaFirst',
  'betaWanted',
  'betaAlternative',
  'settingEarly',
  'settingLater',
]);

/** A first-send group on one climb reads like a climb row; over several it counts them. */
function isClimbRow(group: ContributionHistoryGroup): boolean {
  return CLIMB_ROW_KINDS.has(group.kind) && (group.kind !== 'firstSends' || group.count === 1);
}

function climbName(group: ContributionHistoryGroup, t: Translate): string {
  return group.climb?.name?.trim() || t('row.unreadableClimb');
}

function boardAngle(group: ContributionHistoryGroup, t: Translate): string | null {
  const boardType = group.boardType ?? group.climb?.boardType ?? null;
  if (!boardType) {
    return null;
  }
  const board = formatBoardDisplayName(boardType);
  return group.angle == null ? board : t('row.boardAngle', { board, angle: group.angle });
}

/**
 * A group over your own stars, grades or strength bonuses keeps its glyph even
 * on one climb: "Your stars on Crimpy Boi", "... on a climb" or "... on 4
 * climbs". One climb is its own key, not a plural form: zh has no "one" form.
 */
function aboutYouTitle(
  group: ContributionHistoryGroup,
  prefix: 'strength' | 'ratingQuality' | 'ratingGrade',
  t: Translate,
  locale: string,
): string {
  if (group.count === 1) {
    return group.climb ? t(`row.${prefix}One`, { climb: climbName(group, t) }) : t(`row.${prefix}Hidden`);
  }
  return t(`row.${prefix}`, { count: group.count, climbs: formatCount(group.count, locale) });
}

function titleFor(group: ContributionHistoryGroup, copyKey: HistoryCopyKey, t: Translate, locale: string): string {
  const shownCount = formatCount(group.count, locale);
  if (copyKey === 'row.corrected') {
    return t('row.corrected', { count: group.count, sends: shownCount });
  }
  if (copyKey === 'row.unreadableClimb' || isClimbRow(group)) {
    return climbName(group, t);
  }
  switch (group.kind) {
    case 'activeWeek':
      return t('row.activeWeek');
    case 'firstSends':
      return t('row.firstSends', { count: group.count, climbs: shownCount });
    case 'strength':
    case 'ratingQuality':
    case 'ratingGrade':
      return aboutYouTitle(group, group.kind, t, locale);
    case 'referralActivation':
    case 'referralRetention':
      return t(`row.${group.kind}`, { count: group.count, climbers: shownCount });
    default:
      return climbName(group, t);
  }
}

/** What a climb row says it is, ahead of the board and angle. */
function climbRowLabel(group: ContributionHistoryGroup, t: Translate, locale: string): string | null {
  const sends = formatCount(group.count, locale);
  switch (group.kind) {
    case 'firstSends':
      return t('row.firstSend');
    case 'betaFirst':
    case 'betaWanted':
    case 'betaAlternative':
      // One group can hold several videos on the climb that day; one video is its own key (zh has no "one" form).
      return group.count > 1
        ? t(`row.${group.kind}Videos`, { count: group.count, videos: sends })
        : t(`row.${group.kind}`);
    case 'settingEarly':
    case 'settingLater':
      return t(`row.${group.kind}`, { count: group.count, sends });
    default:
      return null;
  }
}

/**
 * What tells a revoked row apart from its neighbours: its week, or what the
 * climb row earned ("First beta"). Null on a correction, whose title already
 * says why, and on rows whose title names the kind.
 */
function revokedDetail(
  group: ContributionHistoryGroup,
  copyKey: HistoryCopyKey,
  t: Translate,
  locale: string,
): string | null {
  if (copyKey === 'row.corrected') {
    return null;
  }
  if (group.kind === 'activeWeek') {
    return t('row.weekOf', { date: formatHistoryDay(group.period, locale) });
  }
  return isClimbRow(group) ? climbRowLabel(group, t, locale) : null;
}

/** A live row's detail line, or a revoked one's detail and the reason it was taken back. */
function subtitleFor(
  group: ContributionHistoryGroup,
  copyKey: HistoryCopyKey,
  t: Translate,
  locale: string,
): string | null {
  if (group.revoked) {
    // "Corrected · 14 sends" already says why in its title.
    const reason = copyKey === 'row.corrected' || !group.revokeReason ? null : t(`reason.${group.revokeReason}`);
    return [revokedDetail(group, copyKey, t, locale), reason].filter(Boolean).join(' · ') || null;
  }
  if (group.kind === 'activeWeek') {
    return t('row.weekOf', { date: formatHistoryDay(group.period, locale) });
  }
  if (group.kind === 'referralActivation' || group.kind === 'referralRetention') {
    return null;
  }
  const label = isClimbRow(group) ? climbRowLabel(group, t, locale) : null;
  return [label, boardAngle(group, t)].filter(Boolean).join(' · ') || null;
}

function artFor(group: ContributionHistoryGroup, copyKey: HistoryCopyKey): ContributionRowArt {
  const climb = group.climb;
  if (copyKey !== 'row.corrected' && isClimbRow(group) && climb?.frames) {
    const boardConfig = getBoardConfigForClimb(climb.boardType, climb.layoutId, null);
    if (boardConfig) {
      return { kind: 'climb', climbUuid: climb.uuid, frames: climb.frames, boardConfig };
    }
  }
  return { kind: 'glyph', icon: GLYPHS[group.kind] };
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
    ? [title, revokedDetail(group, copyKey, t, locale), t('row.takenBackA11y', { count: group.points, points, reason })]
        .filter(Boolean)
        .join(', ')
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
