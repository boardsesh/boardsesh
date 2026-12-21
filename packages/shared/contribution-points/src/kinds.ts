/**
 * Every contribution kind, its category, what its `source_id` names and
 * whether anything writes it yet. Plan section 5.3.
 */

/** `setting` and `help` count toward the rung and karma; `community` counts toward the rung only. */
export type ContributionCategory = 'setting' | 'help' | 'community';

/**
 * What a row's `source_id` is made of:
 * - `climb_sender`: `board:climb:sender`
 * - `climb`: `board:climb`
 * - `climb_angle`: `board:climb:angle`
 * - `referral`: the referred `user_id`
 * - `award`: `award:<id>`
 * - `video_viewer`: `video:viewer`
 * - `draft_tester`: `draft:<id>:tester`
 */
export type ContributionSourceType =
  | 'climb_sender'
  | 'climb'
  | 'climb_angle'
  | 'referral'
  | 'award'
  | 'video_viewer'
  | 'draft_tester';

/** `live`: a planner writes it. `reserved`: named so a later issue adds it without a rename. */
export type ContributionKindStatus = 'live' | 'reserved';

export type ContributionKindConfig = {
  category: ContributionCategory;
  sourceType: ContributionSourceType;
  status: ContributionKindStatus;
};

export const CONTRIBUTION_KINDS = {
  setting_send: { category: 'setting', sourceType: 'climb_sender', status: 'live' },
  setting_early: { category: 'setting', sourceType: 'climb_sender', status: 'live' },
  setting_star: { category: 'setting', sourceType: 'climb_sender', status: 'live' },
  help_first_beta: { category: 'help', sourceType: 'climb', status: 'live' },
  help_rating: { category: 'help', sourceType: 'climb_angle', status: 'live' },
  help_rating_scarce: { category: 'help', sourceType: 'climb_angle', status: 'live' },
  // Planned and written only once #8934 (referrals) is on main.
  community_referral: { category: 'community', sourceType: 'referral', status: 'live' },
  setting_award: { category: 'setting', sourceType: 'award', status: 'reserved' }, // #8410
  help_beta_wanted: { category: 'help', sourceType: 'climb', status: 'reserved' }, // #8416
  help_beta_views: { category: 'help', sourceType: 'video_viewer', status: 'reserved' }, // #8417
  help_feedback: { category: 'help', sourceType: 'draft_tester', status: 'reserved' }, // #3623
  help_feedback_helpful: { category: 'help', sourceType: 'draft_tester', status: 'reserved' }, // #3623
} as const satisfies Record<string, ContributionKindConfig>;

export type ContributionKind = keyof typeof CONTRIBUTION_KINDS;

export type LiveContributionKind = {
  [Kind in ContributionKind]: (typeof CONTRIBUTION_KINDS)[Kind]['status'] extends 'live' ? Kind : never;
}[ContributionKind];

export type ReservedContributionKind = Exclude<ContributionKind, LiveContributionKind>;

export const LIVE_CONTRIBUTION_KINDS: readonly LiveContributionKind[] = [
  'setting_send',
  'setting_early',
  'setting_star',
  'help_first_beta',
  'help_rating',
  'help_rating_scarce',
  'community_referral',
];

export function isContributionKind(candidate: string): candidate is ContributionKind {
  return Object.hasOwn(CONTRIBUTION_KINDS, candidate);
}

export function kindConfig(kind: ContributionKind): ContributionKindConfig {
  return CONTRIBUTION_KINDS[kind];
}

/** Kinds caused by another climber's send of the earner's climb. */
export const SETTING_SEND_KINDS = ['setting_send', 'setting_early', 'setting_star'] as const;

/** Kinds caused by the earner's own send (a rating or a video on their own send). */
export const OWN_SEND_KINDS = ['help_first_beta', 'help_rating', 'help_rating_scarce'] as const;

/** The Community builder achievement on Codex's `/referrals` screen (`referral-contract.md` section 5). */
export const COMMUNITY_BUILDER = { key: 'communityBuilder', threshold: 3 } as const;

/** `source_id` of a `climb_sender` row. */
export function climbSenderSourceId(boardType: string, climbUuid: string, senderId: string): string {
  return `${boardType}:${climbUuid}:${senderId}`;
}

/** `source_id` of a `climb` row. */
export function climbSourceId(boardType: string, climbUuid: string): string {
  return `${boardType}:${climbUuid}`;
}

/** `source_id` of a `climb_angle` row. */
export function climbAngleSourceId(boardType: string, climbUuid: string, angle: number): string {
  return `${boardType}:${climbUuid}:${angle}`;
}
