/**
 * Plain fact and row shapes for the contribution points ledger (#8409).
 *
 * The planners are pure functions of these facts. The backend worker reads
 * them from Postgres (`contribution_tick_facts`, `board_climbs`,
 * `board_beta_links`, `content_privacy`, `users`, `referrals`) and hands them
 * over; nothing in this package does I/O. Every time is the server's time.
 */
import type { ContributionCategory, ContributionKind, ContributionSourceType } from './kinds';

/** `content_privacy.audience` for a tick or a beta row. A row with no privacy row reads as `public`. */
export type ContentAudience = 'public' | 'followers' | 'only_me';

/** `boardsesh_ticks.origin`. Only `native` ticks earn. */
export type TickOrigin = 'native' | 'aurora_pull' | 'kilter_pull' | 'json_import' | 'moonboard_import';

export type TickStatus = 'flash' | 'send' | 'attempt';

/** `boardsesh_ticks.reporting_time_precision`. Null for ticks written before 0338. */
export type TickTimePrecision = 'instant' | 'day' | null;

/** One account. A missing account (deleted) fails every guard that needs it. */
export type AccountFact = {
  userId: string;
  /** `users.created_at`, server time. */
  createdAt: Date;
};

/** One `board_climbs` row. */
export type ClimbFact = {
  boardType: string;
  climbUuid: string;
  /** `board_climbs.user_id`: the Boardsesh author. Null for Aurora- and Kilter-set climbs. */
  setterId: string | null;
  isDraft: boolean | null;
  isListed: boolean | null;
  isHidden: boolean | null;
};

/** One `contribution_tick_facts` row: a tick plus its audience. */
export type TickFact = {
  tickUuid: string;
  userId: string;
  boardType: string;
  climbUuid: string;
  layoutId: number | null;
  /** `reporting_board_id` at acceptance. */
  boardId: number | null;
  /** `reporting_gym_id` at acceptance. */
  gymId: number | null;
  angle: number;
  status: TickStatus;
  origin: TickOrigin;
  /** 1-5 stars, null when the climber gave none. */
  quality: number | null;
  /** Server `created_at`: the only time caps, buckets, age gates and `earned_at` read. */
  createdAt: Date;
  /** Client `climbed_at`: a display label and one input to the catch-up rule, nothing else. */
  climbedAt: Date;
  precision: TickTimePrecision;
  audience: ContentAudience;
};

/** Where a beta row came from: an Aurora sync, or a Boardsesh user attaching it. */
export type BetaOrigin = 'aurora' | 'user';

/** One `board_beta_links` row with the audience of the row and of its attached tick. */
export type BetaFact = {
  boardType: string;
  climbUuid: string;
  /** Part of the primary key; the last tie-break when two rows share a time. */
  link: string;
  origin: BetaOrigin;
  /** `created_at` as stored: ISO for native rows, `YYYY-MM-DD HH:MM:SS.ffffff` (UTC) for Aurora rows. */
  createdAt: string | null;
  createdByUserId: string | null;
  tickUuid: string | null;
  /** `betaLinkIdentity(link)`: `instagram:…`, `tiktok:…` or `raw:…`. */
  videoIdentity: string | null;
  thumbnail: string | null;
  foreignUsername: string | null;
  audience: ContentAudience;
  /** Audience of the attached tick, null when no tick is attached. */
  tickAudience: ContentAudience | null;
};

/** One `referrals` row (Codex's table, #8934). */
export type ReferralFact = {
  referredUserId: string;
  referrerId: string;
  /** Equal to the referred account's `users.created_at`. */
  signedUpAt: Date;
  excluded: boolean;
};

/** One `contribution_overrides` row: an admin veto that survives a rebuild. */
export type ContributionOverride = {
  /** The earner whose row is vetoed: the table key is (user_id, kind, source_id). */
  userId: string;
  kind: ContributionKind;
  sourceId: string;
};

/** Why a ledger row was revoked, as stored in `contribution_points.revoke_reason`. */
export type ContributionRevokeReason =
  | 'superseded'
  | 'send_removed'
  | 'send_deleted'
  | 'send_private'
  | 'climb_hidden'
  | 'climb_draft'
  | 'video_removed'
  | 'invite_removed'
  | 'corrected';

/**
 * A row a planner wants live. The identity is `(userId, kind, sourceId)`;
 * every other column is a value column, and a change to any of them
 * supersedes the live row instead of editing it.
 */
export type DesiredRow = {
  /** The earner. */
  userId: string;
  /** The climber whose action caused the row. Never exposed over the API. */
  actorId: string | null;
  kind: ContributionKind;
  category: ContributionCategory;
  sourceType: ContributionSourceType;
  sourceId: string;
  points: number;
  earnedAt: Date;
  configVersion: number;
  /** Place copied from the causing tick. All null for community rows. */
  boardType: string | null;
  layoutId: number | null;
  boardId: number | null;
  gymId: number | null;
  climbUuid: string | null;
  tickUuid: string | null;
};

/** A ledger row as read back from `contribution_points`. */
export type ExistingRow = DesiredRow & {
  id: number;
  revokedAt: Date | null;
  revokeReason: ContributionRevokeReason | null;
};
