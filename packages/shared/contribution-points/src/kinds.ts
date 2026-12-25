/**
 * Every contribution kind, its category, what its `source_id` names and
 * whether anything writes it yet. The kinds follow the boardsesh-science
 * karma reward model (`science-alignment.md` section 2).
 */

/**
 * - `climbing`: your own climbing (active weeks, first sends, strength). Rung only.
 * - `setting`: other climbers' first sends of your climbs. Rung only.
 * - `help`: ratings, notes, feedback and beta. Rung and karma (#8422).
 * - `community`: climbers you invited. Rung only.
 */
export type ContributionCategory = 'climbing' | 'setting' | 'help' | 'community';

/**
 * What a row's `source_id` is made of. Every climb in a `source_id` is the
 * canonical climb, resolved through `board_climb_aliases`.
 * - `week`: `week:YYYY-Www` (ISO week, UTC)
 * - `climb`: `board:climb`
 * - `climb_angle`: `board:climb:angle`
 * - `climb_sender`: `board:climb:sender`
 * - `beta`: `board:climb:videoIdentity`
 * - `referral`: the referred `user_id`
 * - `award`: `award:<id>`
 * - `draft_tester`: `draft:<id>:tester`
 * - `draft_retest`: `draft:<id>:tester:retest`
 */
export type ContributionSourceType =
  | 'week'
  | 'climb'
  | 'climb_angle'
  | 'climb_sender'
  | 'beta'
  | 'referral'
  | 'award'
  | 'draft_tester'
  | 'draft_retest';

/** `live`: a planner writes it. `reserved`: named so a later issue adds it without a rename. */
export type ContributionKindStatus = 'live' | 'reserved';

export type ContributionKindConfig = {
  category: ContributionCategory;
  sourceType: ContributionSourceType;
  status: ContributionKindStatus;
};

export const CONTRIBUTION_KINDS = {
  climb_participation: { category: 'climbing', sourceType: 'week', status: 'live' },
  climb_first_send: { category: 'climbing', sourceType: 'climb', status: 'live' },
  climb_strength: { category: 'climbing', sourceType: 'climb', status: 'live' },
  help_rating_quality: { category: 'help', sourceType: 'climb_angle', status: 'live' },
  help_rating_grade: { category: 'help', sourceType: 'climb_angle', status: 'live' },
  help_rating_quality_scarce: { category: 'help', sourceType: 'climb_angle', status: 'live' },
  help_rating_grade_scarce: { category: 'help', sourceType: 'climb_angle', status: 'live' },
  help_beta_first: { category: 'help', sourceType: 'beta', status: 'live' },
  help_beta_wanted: { category: 'help', sourceType: 'beta', status: 'live' },
  help_beta_alternative: { category: 'help', sourceType: 'beta', status: 'live' },
  setting_early: { category: 'setting', sourceType: 'climb_sender', status: 'live' },
  setting_later: { category: 'setting', sourceType: 'climb_sender', status: 'live' },
  // Priced by taper position (`referralPriceFor`), never flat.
  community_referral_activation: { category: 'community', sourceType: 'referral', status: 'live' },
  community_referral_retention: { category: 'community', sourceType: 'referral', status: 'live' },
  // Earns only with independent usefulness corroboration, which no table holds yet.
  help_note: { category: 'help', sourceType: 'climb', status: 'reserved' },
  help_feedback: { category: 'help', sourceType: 'draft_tester', status: 'reserved' }, // #3623
  help_feedback_helpful: { category: 'help', sourceType: 'draft_tester', status: 'reserved' }, // #3623
  help_retest: { category: 'help', sourceType: 'draft_retest', status: 'reserved' }, // #3623
  setting_award: { category: 'setting', sourceType: 'award', status: 'reserved' }, // #8410, no price yet
} as const satisfies Record<string, ContributionKindConfig>;

export type ContributionKind = keyof typeof CONTRIBUTION_KINDS;

export type LiveContributionKind = {
  [Kind in ContributionKind]: (typeof CONTRIBUTION_KINDS)[Kind]['status'] extends 'live' ? Kind : never;
}[ContributionKind];

export type ReservedContributionKind = Exclude<ContributionKind, LiveContributionKind>;

export function isContributionKind(candidate: string): candidate is ContributionKind {
  return Object.hasOwn(CONTRIBUTION_KINDS, candidate);
}

export function kindConfig(kind: ContributionKind): ContributionKindConfig {
  return CONTRIBUTION_KINDS[kind];
}

/** Karma (#8422) is the `help` subset: ratings, notes, feedback and beta. */
export function countsTowardKarma(kind: ContributionKind): boolean {
  return CONTRIBUTION_KINDS[kind].category === 'help';
}

/**
 * Kinds planned together. Each family has one planner and one cap bucket per
 * earner, so a replan scopes ledger rows by (earner, family, bucket).
 */
export const CONTRIBUTION_KIND_FAMILIES = {
  climbing: ['climb_participation', 'climb_first_send', 'climb_strength'],
  rating: ['help_rating_quality', 'help_rating_grade', 'help_rating_quality_scarce', 'help_rating_grade_scarce'],
  beta: ['help_beta_first', 'help_beta_wanted', 'help_beta_alternative'],
  setting: ['setting_early', 'setting_later'],
  referral: ['community_referral_activation', 'community_referral_retention'],
} as const satisfies Record<string, readonly LiveContributionKind[]>;

export type ContributionKindFamily = keyof typeof CONTRIBUTION_KIND_FAMILIES;

/** The two referral kinds, priced by the invitee's taper position (`referralPriceFor`). */
export type ReferralKind = (typeof CONTRIBUTION_KIND_FAMILIES.referral)[number];

export function isReferralKind(kind: ContributionKind): kind is ReferralKind {
  return (CONTRIBUTION_KIND_FAMILIES.referral as readonly string[]).includes(kind);
}

export const LIVE_CONTRIBUTION_KINDS: readonly LiveContributionKind[] =
  Object.values(CONTRIBUTION_KIND_FAMILIES).flat();

/** The family a live kind is planned in; null for a reserved kind. */
export function kindFamilyOf(kind: ContributionKind): ContributionKindFamily | null {
  for (const [family, kinds] of Object.entries(CONTRIBUTION_KIND_FAMILIES)) {
    if ((kinds as readonly string[]).includes(kind)) {
      return family as ContributionKindFamily;
    }
  }
  return null;
}

/** The bucket of a row whose kind has no cap. Every live kind has one. */
export const NO_BUCKET = 'none';

/**
 * The Community builder achievement on the `/referrals` screen. Its count is
 * the inviter's invitees holding a live `COMMUNITY_BUILDER_KIND` row, which
 * lands at signup + 7 days, not the dashboard's "Started" count.
 */
export const COMMUNITY_BUILDER = { key: 'communityBuilder', threshold: 3 } as const;

/** The kind whose live rows Community builder counts, one per invitee. */
export const COMMUNITY_BUILDER_KIND = 'community_referral_activation' satisfies ReferralKind;

/** `source_id` of a `week` row: `week:YYYY-Www`. */
export function weekSourceId(isoWeekLabel: string): string {
  return `week:${isoWeekLabel}`;
}

const WEEK_SOURCE_ID = /^week:(\d{4}-W\d{2})$/;

/** The ISO week of a `week:` source id, null for anything else. */
export function parseWeekSourceId(sourceId: string): string | null {
  return WEEK_SOURCE_ID.exec(sourceId)?.[1] ?? null;
}

/** `source_id` of a `climb` row. `canonicalClimbUuid` is the alias-resolved climb. */
export function climbSourceId(boardType: string, canonicalClimbUuid: string): string {
  return `${boardType}:${canonicalClimbUuid}`;
}

/** `source_id` of a `climb_angle` row. */
export function climbAngleSourceId(boardType: string, canonicalClimbUuid: string, angle: number): string {
  return `${boardType}:${canonicalClimbUuid}:${angle}`;
}

/** `source_id` of a `climb_sender` row. */
export function climbSenderSourceId(boardType: string, canonicalClimbUuid: string, senderId: string): string {
  return `${boardType}:${canonicalClimbUuid}:${senderId}`;
}

/** `source_id` of a `beta` row: one video identity earns once per canonical climb. */
export function betaSourceId(boardType: string, canonicalClimbUuid: string, videoIdentity: string): string {
  return `${boardType}:${canonicalClimbUuid}:${videoIdentity}`;
}

/** The board and climb at the front of a climb-keyed `source_id` (`climb`, `climb_angle`, `climb_sender`, `beta`). */
export function climbOfSourceId(sourceId: string): { boardType: string; climbUuid: string } | null {
  const [boardType, climbUuid] = sourceId.split(':');
  return boardType && climbUuid ? { boardType, climbUuid } : null;
}
