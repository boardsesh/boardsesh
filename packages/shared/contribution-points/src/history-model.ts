/**
 * The pure view model behind Screen A, "Your points" (plan 3.1, 3.3, 3.7;
 * `science-alignment.md` 4.4 and PR 1 row). Thin mobile views render what
 * this returns; the GraphQL reader groups the same way in SQL.
 *
 * Rules:
 * - Rows group by (period, climb, kind group, revoked, reason). The period is
 *   the server UTC day of `earned_at`; active-week rows group by the ISO
 *   week's Monday. Referral rows are lifetime groups, period `'all'`, never a
 *   month (owner decision 7): a month would split one signup cohort across
 *   the history pages and show one invitee's month, beyond the totals the
 *   invitee agreed to share. Lifetime groups come first, ahead of the newest
 *   month.
 * - Own first sends, strength and ratings of one period share a group across
 *   climbs ("3 new sends"). Setting and beta rows group per climb.
 * - `superseded` rows never show; the live row replacing them does.
 * - A revocation caused by another climber always reads "Send removed" or
 *   "Invite no longer counts". Specific send reasons show only on the
 *   earner's own actions (climbing, ratings and beta).
 * - A climb the viewer can't read (back in someone's drafts) is "A climb".
 * - Referral rows stay out below 5 counted signups (`showsReferrals`).
 */
import { isReferralKind, kindFamilyOf, type ContributionKind, type LiveContributionKind } from './kinds';
import { compareKeys, isoWeekMonday, utcDay } from './time';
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

/** What a history group counts. Scarce bonuses fold into their field's group. */
export type HistoryKindGroup =
  | 'activeWeek'
  | 'firstSends'
  | 'strength'
  | 'ratingQuality'
  | 'ratingGrade'
  | 'betaFirst'
  | 'betaWanted'
  | 'betaAlternative'
  | 'settingEarly'
  | 'settingLater'
  | 'referralActivation'
  | 'referralRetention';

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
export type HistoryCopyKey = `row.${HistoryKindGroup}` | 'row.unreadableClimb' | 'row.corrected';

/** `all`: a lifetime group (referral rows only), shown as "All time". */
export type HistoryPeriodKind = 'day' | 'week' | 'all';

/** The period of a lifetime group, and the `month` of its section. */
export const LIFETIME_PERIOD = 'all';

export type HistoryGroup = {
  /** `YYYY-MM-DD` (the ISO week's Monday for active weeks), or `LIFETIME_PERIOD` for referral groups. */
  period: string;
  periodKind: HistoryPeriodKind;
  kindGroup: HistoryKindGroup;
  /** The climb, when the group has exactly one readable climb. */
  climb: { boardType: string; climbUuid: string } | null;
  /** The group's one climb exists but the viewer can't read it. */
  unreadableClimb: boolean;
  /** The angle all rows share, else null. */
  angle: number | null;
  /** Weeks, climbs, senders, videos or invited climbers, by kind group. */
  count: number;
  points: number;
  revoked: boolean;
  reason: HistoryReason | null;
  copyKey: HistoryCopyKey;
};

export type HistorySection = {
  /** `YYYY-MM`, or `LIFETIME_PERIOD` for the "All time" section of referral groups. */
  month: string;
  /** Points of the section's live groups. */
  livePoints: number;
  groups: HistoryGroup[];
};

export type HistoryModelOptions = {
  /** False below the inviter's 5 counted signups (`showsReferrals`): referral rows stay out entirely. */
  showReferrals: boolean;
};

/** The history kind group of every live kind. The GraphQL reader groups by the same map. */
export const HISTORY_KIND_GROUPS: Readonly<Record<LiveContributionKind, HistoryKindGroup>> = {
  climb_participation: 'activeWeek',
  climb_first_send: 'firstSends',
  climb_strength: 'strength',
  help_rating_quality: 'ratingQuality',
  help_rating_quality_scarce: 'ratingQuality',
  help_rating_grade: 'ratingGrade',
  help_rating_grade_scarce: 'ratingGrade',
  help_beta_first: 'betaFirst',
  help_beta_wanted: 'betaWanted',
  help_beta_alternative: 'betaAlternative',
  setting_early: 'settingEarly',
  setting_later: 'settingLater',
  community_referral_activation: 'referralActivation',
  community_referral_retention: 'referralRetention',
};

/** The order of kind groups inside one period. The GraphQL reader pages in the same order. */
export const HISTORY_KIND_GROUP_ORDER: readonly HistoryKindGroup[] = [
  'activeWeek',
  'firstSends',
  'strength',
  'settingEarly',
  'settingLater',
  'ratingQuality',
  'ratingGrade',
  'betaWanted',
  'betaFirst',
  'betaAlternative',
  'referralActivation',
  'referralRetention',
];

/** Looked up by any kind: a reserved kind has no history group, so its rows never show. */
const KIND_GROUP_BY_ANY_KIND: Readonly<Partial<Record<ContributionKind, HistoryKindGroup>>> = HISTORY_KIND_GROUPS;

/** Groups that span climbs: one row per period, counted in climbs. */
const CROSS_CLIMB_GROUPS: ReadonlySet<HistoryKindGroup> = new Set([
  'activeWeek',
  'firstSends',
  'strength',
  'ratingQuality',
  'ratingGrade',
]);

const REFERRAL_GROUPS: ReadonlySet<HistoryKindGroup> = new Set(['referralActivation', 'referralRetention']);
const SETTING_GROUPS: ReadonlySet<HistoryKindGroup> = new Set(['settingEarly', 'settingLater']);

const UNREADABLE_CLIMB_KEY = 'unreadable';
/** The climb key of a group over many climbs, or of a referral group. */
const ANY_CLIMB_KEY = '*';

/** Kinds the earner caused themselves: their own climbing, ratings and beta. */
function isOwnAction(kind: ContributionKind): boolean {
  const family = kindFamilyOf(kind);
  return family === 'climbing' || family === 'rating' || family === 'beta';
}

/** The reason the earner sees. Another climber's choice collapses to `sendRemoved`. */
export function historyReasonFor(kind: ContributionKind, stored: ContributionRevokeReason | null): HistoryReason {
  if (isReferralKind(kind)) {
    return 'inviteRemoved';
  }
  const ownAction = isOwnAction(kind);
  switch (stored) {
    case 'invite_removed':
      return 'inviteRemoved';
    case 'send_removed':
      return 'sendRemoved';
    case 'send_deleted':
      return ownAction ? 'sendDeleted' : 'sendRemoved';
    case 'send_private':
      return ownAction ? 'sendPrivate' : 'sendRemoved';
    case 'climb_hidden':
      return 'climbHidden';
    case 'climb_draft':
      return 'climbDraft';
    case 'video_removed':
      return ownAction ? 'videoRemoved' : 'corrected';
    default:
      return 'corrected';
  }
}

type GroupAccumulator = {
  group: HistoryGroup;
  /** A per-climb group of climbs the viewer can't read. */
  groupedUnreadable: boolean;
  countKeys: Set<string>;
  climbKeys: Set<string>;
  readableClimbs: Map<string, { boardType: string; climbUuid: string }>;
  angles: Set<number | null>;
};

function climbKeyOf(row: HistoryLedgerRow): string | null {
  return row.boardType && row.climbUuid ? `${row.boardType}:${row.climbUuid}` : null;
}

/** The fields a group's title depends on, as the model and the GraphQL group both carry them. */
export type HistoryCopyInput = Pick<HistoryGroup, 'kindGroup' | 'revoked' | 'reason' | 'unreadableClimb'>;

/** The `contributions:row.*` key for a group's title, from the model or from a served group. */
export function historyCopyKeyFor(group: HistoryCopyInput): HistoryCopyKey {
  if (SETTING_GROUPS.has(group.kindGroup) && group.revoked && group.reason === 'corrected') {
    return 'row.corrected';
  }
  if (!CROSS_CLIMB_GROUPS.has(group.kindGroup) && !REFERRAL_GROUPS.has(group.kindGroup) && group.unreadableClimb) {
    return 'row.unreadableClimb';
  }
  return `row.${group.kindGroup}`;
}

function finishGroup(accumulator: GroupAccumulator): HistoryGroup {
  const { group, groupedUnreadable, countKeys, climbKeys, readableClimbs, angles } = accumulator;
  const singleClimbKey = climbKeys.size === 1 ? [...climbKeys][0] : null;
  const singleClimb = singleClimbKey && !groupedUnreadable ? (readableClimbs.get(singleClimbKey) ?? null) : null;
  const countsClimbs = group.kindGroup === 'ratingQuality' || group.kindGroup === 'ratingGrade';
  const finished: HistoryGroup = {
    ...group,
    count: countsClimbs ? climbKeys.size : countKeys.size,
    climb: singleClimb,
    unreadableClimb: groupedUnreadable || (singleClimbKey !== null && singleClimb === null),
    angle: angles.size === 1 ? [...angles][0] : null,
  };
  return { ...finished, copyKey: historyCopyKeyFor(finished) };
}

function periodOf(kindGroup: HistoryKindGroup, earnedAt: Date): { period: string; periodKind: HistoryPeriodKind } {
  if (REFERRAL_GROUPS.has(kindGroup)) {
    // Never `earned_at`: it is signup + 7 or + 28 days and would date the invitee.
    return { period: LIFETIME_PERIOD, periodKind: 'all' };
  }
  if (kindGroup === 'activeWeek') {
    return { period: utcDay(isoWeekMonday(earnedAt)), periodKind: 'week' };
  }
  return { period: utcDay(earnedAt), periodKind: 'day' };
}

/** Group the earner's ledger rows for Screen A. */
export function buildHistoryGroups(rows: readonly HistoryLedgerRow[], options: HistoryModelOptions): HistoryGroup[] {
  const accumulators = new Map<string, GroupAccumulator>();
  for (const row of rows) {
    const kindGroup = KIND_GROUP_BY_ANY_KIND[row.kind];
    const revoked = row.revokedAt !== null;
    const hiddenReferral = kindGroup !== undefined && REFERRAL_GROUPS.has(kindGroup) && !options.showReferrals;
    if (!kindGroup || row.revokeReason === 'superseded' || hiddenReferral) {
      continue;
    }
    const reason = revoked ? historyReasonFor(row.kind, row.revokeReason) : null;
    const { period, periodKind } = periodOf(kindGroup, row.earnedAt);
    const climbKey = climbKeyOf(row);
    const readableClimbKey = climbKey && row.climbReadable ? climbKey : UNREADABLE_CLIMB_KEY;
    const groupClimbKey = isPerClimbGroup(kindGroup) ? readableClimbKey : ANY_CLIMB_KEY;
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
        copyKey: `row.${kindGroup}`,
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

function isPerClimbGroup(kindGroup: HistoryKindGroup): boolean {
  return !CROSS_CLIMB_GROUPS.has(kindGroup) && !REFERRAL_GROUPS.has(kindGroup);
}

/**
 * The group's climb key as the GraphQL reader sorts it (byte order):
 * `board:climb` for a readable per-climb group, `unreadable` for the per-climb
 * group of climbs the viewer can't read, `*` for every other group.
 */
function climbSortKey(group: HistoryGroup): string {
  if (!isPerClimbGroup(group.kindGroup)) {
    return ANY_CLIMB_KEY;
  }
  return group.climb ? `${group.climb.boardType}:${group.climb.climbUuid}` : UNREADABLE_CLIMB_KEY;
}

/** The section a group belongs to: its `YYYY-MM`, or `LIFETIME_PERIOD`. */
function sectionOf(group: Pick<HistoryGroup, 'period' | 'periodKind'>): string {
  return group.periodKind === 'all' ? LIFETIME_PERIOD : group.period.slice(0, 7);
}

/**
 * Lifetime (referral) groups first; then newest month first; then newest
 * period, kind group, climb, live before taken back, and the shown reason.
 * The GraphQL reader's keyset cursor pages in this order.
 */
function compareGroups(left: HistoryGroup, right: HistoryGroup): number {
  const leftIsLifetime = left.periodKind === 'all';
  if (leftIsLifetime !== (right.periodKind === 'all')) {
    return leftIsLifetime ? -1 : 1;
  }
  const monthDelta = compareKeys(sectionOf(right), sectionOf(left));
  if (monthDelta !== 0) {
    return monthDelta;
  }
  return (
    compareKeys(right.period, left.period) ||
    HISTORY_KIND_GROUP_ORDER.indexOf(left.kindGroup) - HISTORY_KIND_GROUP_ORDER.indexOf(right.kindGroup) ||
    compareKeys(climbSortKey(left), climbSortKey(right)) ||
    Number(left.revoked) - Number(right.revoked) ||
    compareKeys(left.reason ?? '', right.reason ?? '')
  );
}

/** What sectioning reads from a group: the model's own or one the GraphQL reader served. */
export type HistorySectionInput = Pick<HistoryGroup, 'period' | 'periodKind' | 'points' | 'revoked'>;

export type HistoryMonthSection<Group extends HistorySectionInput> = {
  /** `YYYY-MM`, or `LIFETIME_PERIOD` for the "All time" section of referral groups. */
  month: string;
  /** Points of the section's live groups. */
  livePoints: number;
  groups: Group[];
};

/**
 * Already ordered groups (lifetime referral groups first, then newest month
 * first, as `buildHistoryGroups` and the history query return them) in
 * sections. A month split over two pages comes back as one section, since the
 * pages are joined before this runs.
 */
export function groupHistorySections<Group extends HistorySectionInput>(
  groups: readonly Group[],
): HistoryMonthSection<Group>[] {
  const sections: HistoryMonthSection<Group>[] = [];
  for (const group of groups) {
    const month = sectionOf(group);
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

/**
 * Groups in sections, each with its live points ("December · 38 points"): the
 * "All time" section of referral groups first, then months, newest first.
 */
export function buildHistorySections(
  rows: readonly HistoryLedgerRow[],
  options: HistoryModelOptions,
): HistorySection[] {
  return groupHistorySections(buildHistoryGroups(rows, options));
}
