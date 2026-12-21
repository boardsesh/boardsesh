/**
 * The pure view model behind Screen A, "Your points" (plan 3.1, 3.3, 3.7).
 * Thin mobile views render what this returns; the GraphQL reader groups the
 * same way in SQL.
 *
 * Rules:
 * - Rows group by (period, climb, kind group, revoked, reason). The period is
 *   the server UTC day of `earned_at`; referral rows group by month only.
 * - Rating rows of one day share a group across climbs ("Your stars on 4 climbs").
 * - `superseded` rows never show; the live row replacing them does.
 * - A revocation caused by another climber always reads "Send removed" or
 *   "Invite no longer counts". Specific send reasons show only on the
 *   earner's own sends (ratings and first beta).
 * - A climb the viewer can't read (back in someone's drafts) is "A climb".
 */
import { OWN_SEND_KINDS, SETTING_SEND_KINDS, type ContributionKind } from './kinds';
import { compareKeys, utcDay, utcMonth } from './time';
import type { ContributionRevokeReason } from './types';

/** One ledger row as the history reader returns it for the signed-in earner. */
export type HistoryLedgerRow = {
  kind: ContributionKind;
  sourceId: string;
  points: number;
  earnedAt: Date;
  revokedAt: Date | null;
  revokeReason: ContributionRevokeReason | null;
  boardType: string | null;
  climbUuid: string | null;
  angle: number | null;
  /** `climbReferenceReadableCondition` for the viewer. False hides the climb's name and art. */
  climbReadable: boolean;
};

export type HistoryKindGroup = 'sends' | 'firstBeta' | 'ratings' | 'referral';

/** A `contributions:reason.*` key. */
export type HistoryReason =
  | 'sendRemoved'
  | 'sendDeleted'
  | 'sendPrivate'
  | 'climbHidden'
  | 'climbDraft'
  | 'videoRemoved'
  | 'inviteRemoved'
  | 'corrected';

/** A `contributions:row.*` key for the row's title. */
export type HistoryCopyKey =
  | 'row.sends'
  | 'row.firstBeta'
  | 'row.ratings'
  | 'row.referral'
  | 'row.unreadableClimb'
  | 'row.corrected';

export type HistoryGroup = {
  /** `YYYY-MM-DD`, or `YYYY-MM` for referral groups. */
  period: string;
  periodKind: 'day' | 'month';
  kindGroup: HistoryKindGroup;
  /** The climb, when the group has exactly one readable climb. */
  climb: { boardType: string; climbUuid: string } | null;
  /** The group's one climb exists but the viewer can't read it. */
  unreadableClimb: boolean;
  /** The angle all rows share, else null. */
  angle: number | null;
  /** Sends, climbs or invited climbers, by kind group. */
  count: number;
  points: number;
  revoked: boolean;
  reason: HistoryReason | null;
  copyKey: HistoryCopyKey;
};

export type HistorySection = {
  /** `YYYY-MM`. */
  month: string;
  /** Points of the month's live groups. */
  livePoints: number;
  groups: HistoryGroup[];
};

export type HistoryModelOptions = {
  /** False below the inviter's 5 counted signups: referral rows stay out entirely. */
  showReferrals: boolean;
};

const KIND_GROUPS: Partial<Record<ContributionKind, HistoryKindGroup>> = {
  ...Object.fromEntries(SETTING_SEND_KINDS.map((kind) => [kind, 'sends'])),
  help_first_beta: 'firstBeta',
  help_rating: 'ratings',
  help_rating_scarce: 'ratings',
  community_referral: 'referral',
};

const KIND_GROUP_ORDER: readonly HistoryKindGroup[] = ['sends', 'firstBeta', 'ratings', 'referral'];

const UNREADABLE_CLIMB_KEY = 'unreadable';

const TITLE_KEYS: Record<HistoryKindGroup, HistoryCopyKey> = {
  sends: 'row.sends',
  firstBeta: 'row.firstBeta',
  ratings: 'row.ratings',
  referral: 'row.referral',
};

/** The reason the earner sees. Another climber's choice collapses to `sendRemoved`. */
export function historyReasonFor(kind: ContributionKind, stored: ContributionRevokeReason | null): HistoryReason {
  const kindGroup = KIND_GROUPS[kind];
  if (kindGroup === 'referral') {
    return 'inviteRemoved';
  }
  const isOwnSend = OWN_SEND_KINDS.some((ownSendKind) => ownSendKind === kind);
  switch (stored) {
    case 'send_removed':
      return 'sendRemoved';
    case 'send_deleted':
      return isOwnSend ? 'sendDeleted' : 'sendRemoved';
    case 'send_private':
      return isOwnSend ? 'sendPrivate' : 'sendRemoved';
    case 'climb_hidden':
      return 'climbHidden';
    case 'climb_draft':
      return 'climbDraft';
    case 'video_removed':
      return isOwnSend ? 'videoRemoved' : 'corrected';
    default:
      return 'corrected';
  }
}

type GroupAccumulator = {
  group: HistoryGroup;
  /** A sends or first-beta group of climbs the viewer can't read. */
  groupedUnreadable: boolean;
  countKeys: Set<string>;
  climbKeys: Set<string>;
  readableClimbs: Map<string, { boardType: string; climbUuid: string }>;
  angles: Set<number | null>;
};

function climbKeyOf(row: HistoryLedgerRow): string | null {
  return row.boardType && row.climbUuid ? `${row.boardType}:${row.climbUuid}` : null;
}

function copyKeyFor(group: HistoryGroup): HistoryCopyKey {
  if (group.kindGroup === 'referral') {
    return 'row.referral';
  }
  if (group.kindGroup === 'sends' && group.revoked && group.reason === 'corrected') {
    return 'row.corrected';
  }
  if (group.kindGroup !== 'ratings' && group.unreadableClimb) {
    return 'row.unreadableClimb';
  }
  return TITLE_KEYS[group.kindGroup];
}

function finishGroup(accumulator: GroupAccumulator): HistoryGroup {
  const { group, groupedUnreadable, countKeys, climbKeys, readableClimbs, angles } = accumulator;
  const singleClimbKey = climbKeys.size === 1 ? [...climbKeys][0] : null;
  const singleClimb = singleClimbKey && !groupedUnreadable ? (readableClimbs.get(singleClimbKey) ?? null) : null;
  const finished: HistoryGroup = {
    ...group,
    count: group.kindGroup === 'ratings' ? climbKeys.size : countKeys.size,
    climb: singleClimb,
    unreadableClimb: groupedUnreadable || (singleClimbKey !== null && singleClimb === null),
    angle: angles.size === 1 ? [...angles][0] : null,
  };
  return { ...finished, copyKey: copyKeyFor(finished) };
}

/** Group the earner's ledger rows for Screen A. */
export function buildHistoryGroups(rows: readonly HistoryLedgerRow[], options: HistoryModelOptions): HistoryGroup[] {
  const accumulators = new Map<string, GroupAccumulator>();
  for (const row of rows) {
    const kindGroup = KIND_GROUPS[row.kind];
    const revoked = row.revokedAt !== null;
    if (!kindGroup || row.revokeReason === 'superseded' || (kindGroup === 'referral' && !options.showReferrals)) {
      continue;
    }
    const reason = revoked ? historyReasonFor(row.kind, row.revokeReason) : null;
    const periodKind = kindGroup === 'referral' ? 'month' : 'day';
    const period = periodKind === 'month' ? utcMonth(row.earnedAt) : utcDay(row.earnedAt);
    const climbKey = climbKeyOf(row);
    const readableClimbKey = climbKey && row.climbReadable ? climbKey : UNREADABLE_CLIMB_KEY;
    const groupClimbKey = kindGroup === 'sends' || kindGroup === 'firstBeta' ? readableClimbKey : '*';
    const key = [period, groupClimbKey, kindGroup, revoked ? 'revoked' : 'live', reason ?? ''].join('\u0000');
    const accumulator = accumulators.get(key) ?? {
      group: {
        period,
        periodKind,
        kindGroup,
        climb: null,
        unreadableClimb: false,
        angle: null,
        count: 0,
        points: 0,
        revoked,
        reason,
        copyKey: TITLE_KEYS[kindGroup],
      },
      groupedUnreadable: groupClimbKey === UNREADABLE_CLIMB_KEY,
      countKeys: new Set<string>(),
      climbKeys: new Set<string>(),
      readableClimbs: new Map<string, { boardType: string; climbUuid: string }>(),
      angles: new Set<number | null>(),
    };
    accumulator.group.points += row.points;
    accumulator.countKeys.add(row.sourceId);
    accumulator.angles.add(row.angle);
    if (climbKey && row.boardType && row.climbUuid) {
      accumulator.climbKeys.add(climbKey);
      if (row.climbReadable) {
        accumulator.readableClimbs.set(climbKey, { boardType: row.boardType, climbUuid: row.climbUuid });
      }
    }
    accumulators.set(key, accumulator);
  }
  return [...accumulators.values()].map(finishGroup).sort(compareGroups);
}

/** Newest period first; referral (month) groups after the month's days; then kind, climb, live before revoked. */
function compareGroups(left: HistoryGroup, right: HistoryGroup): number {
  const monthDelta = compareKeys(right.period.slice(0, 7), left.period.slice(0, 7));
  if (monthDelta !== 0) {
    return monthDelta;
  }
  if (left.periodKind !== right.periodKind) {
    return left.periodKind === 'month' ? 1 : -1;
  }
  return (
    compareKeys(right.period, left.period) ||
    KIND_GROUP_ORDER.indexOf(left.kindGroup) - KIND_GROUP_ORDER.indexOf(right.kindGroup) ||
    compareKeys(left.climb?.climbUuid ?? '', right.climb?.climbUuid ?? '') ||
    Number(left.revoked) - Number(right.revoked) ||
    compareKeys(left.reason ?? '', right.reason ?? '')
  );
}

/** Groups in month sections, each with the month's live points ("December · 38 points"). */
export function buildHistorySections(
  rows: readonly HistoryLedgerRow[],
  options: HistoryModelOptions,
): HistorySection[] {
  const sections: HistorySection[] = [];
  for (const group of buildHistoryGroups(rows, options)) {
    const month = group.period.slice(0, 7);
    let section = sections[sections.length - 1];
    if (!section || section.month !== month) {
      section = { month, livePoints: 0, groups: [] };
      sections.push(section);
    }
    section.groups.push(group);
    section.livePoints += group.revoked ? 0 : group.points;
  }
  return sections;
}
