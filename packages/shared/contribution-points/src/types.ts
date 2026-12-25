/**
 * Plain fact and row shapes for the contribution points ledger (#8409).
 *
 * The planners are pure functions of these facts. The backend worker reads
 * them from Postgres (`contribution_tick_facts`, `board_climbs`,
 * `board_climb_grades`, `board_beta_links`, `content_privacy`, `referrals`)
 * and hands them over; nothing in this package does I/O. Every climb is the
 * canonical climb, resolved through `board_climb_aliases`.
 */
import type { ContributionCategory, ContributionKind, ContributionSourceType } from './kinds';

/** `content_privacy.audience` for a tick or a beta row. A row with no privacy row reads as `public`. */
export type ContentAudience = 'public' | 'followers' | 'only_me';

/**
 * `boardsesh_ticks.origin`. Only `native` ticks earn; other sends only block
 * first sends. That includes `comp`, the ticks the comp logbook writer files
 * from a judge's scoring: they block first sends but earn nothing here.
 */
export type TickOrigin = 'native' | 'aurora_pull' | 'kilter_pull' | 'json_import' | 'moonboard_import' | 'comp';

export type TickStatus = 'flash' | 'send' | 'attempt';

/** One `board_climbs` row of a canonical climb. */
export type ClimbFact = {
  boardType: string;
  /** The canonical climb's uuid. */
  climbUuid: string;
  /** `board_climbs.user_id`: the Boardsesh author. Null for Aurora- and Kilter-set climbs. */
  setterId: string | null;
  isDraft: boolean | null;
  isListed: boolean | null;
  isHidden: boolean | null;
};

/**
 * A tick as the planners see it: a native tick of any status from
 * `contribution_tick_facts`, or a non-native send that blocks a first send.
 * Only native ticks are facts. Blockers come from `contribution_send_blockers`
 * or a live read of `boardsesh_ticks`, and only they carry a non-native
 * `origin`. Kilter-detached ticks are neither (`isContributionFactTick`).
 */
export type TickFact = {
  /** `boardsesh_ticks.id`: the last tie-break of both tick orders. */
  tickId: number;
  tickUuid: string;
  userId: string;
  boardType: string;
  /** The tick's own `climb_uuid`, possibly an alias. */
  climbUuid: string;
  /** The alias-resolved climb every rule and key uses. */
  canonicalClimbUuid: string;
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
  /** The climber's grade opinion, null when they gave none. */
  difficulty: number | null;
  /**
   * `boardsesh_ticks.opinion_managed`: the tick was saved while climb opinions
   * live in `board_climb_ratings`, so `quality` and `difficulty` may be
   * untouched prefills. Until the planners read the real opinion from there,
   * a managed tick carries no opinion and earns no rating rows.
   */
  opinionManaged: boolean;
  /** Server `created_at`: `earned_at`, cap buckets and the rank inside a cap. */
  createdAt: Date;
  /** Client `climbed_at` in UTC: only picks which tick counts (pick order). */
  climbedAt: Date;
  audience: ContentAudience;
};

/** Where a strength grade came from (`science-alignment.md` 2.1.1). */
export type GradeSource = 'crowd' | 'catalogue' | 'none';

/**
 * The current grade at a canonical climb and angle, read at plan time.
 * Never stored on facts: a grade change replans through `grade:` keys.
 */
export type ClimbGrade = {
  boardType: string;
  climbUuid: string;
  angle: number;
  /** `least(5, greatest(0, floor(V / 2)))`; 0 when there is no trusted, mapped grade. */
  gradeBonus: number;
  gradeSource: GradeSource;
};

/** The tick a beta row is attached to: its place and its audience. */
export type BetaAttachedTick = {
  tickUuid: string;
  layoutId: number | null;
  boardId: number | null;
  gymId: number | null;
  audience: ContentAudience;
};

/** One `board_beta_links` row. Every row on a member of the canonical climb is a fact, earning or not. */
export type BetaFact = {
  boardType: string;
  /** The row's own `climb_uuid`, possibly an alias. */
  climbUuid: string;
  canonicalClimbUuid: string;
  /** Part of the primary key and the last tie-break of beta order. */
  link: string;
  /** Null when the video is for every angle. */
  angle: number | null;
  /** `is_listed`. Only `false` takes a row out of the competition. */
  isListed: boolean | null;
  /** `created_at` as stored: ISO for native rows, `YYYY-MM-DD HH:MM:SS.ffffff` (UTC) for Aurora rows. Parsed by the planner. */
  createdAt: string | null;
  createdByUserId: string | null;
  /** `betaLinkIdentity(link)`: `instagram:…`, `tiktok:…` or `raw:…`. */
  videoIdentity: string | null;
  /** `isVerifiedBetaLink`: an Aurora row, or an Instagram row that passed validation. Only verified rows earn. */
  verified: boolean;
  audience: ContentAudience;
  attachedTick: BetaAttachedTick | null;
};

/** One `referrals` row (Codex's table, #8934). The ledger never recomputes its signals. */
export type ReferralFact = {
  referredUserId: string;
  referrerId: string;
  /** Server time: the referred account's `users.created_at`. */
  signedUpAt: Date;
  excluded: boolean;
  /** `activated_at IS NOT NULL`. */
  activated: boolean;
  /** `retained_at IS NOT NULL`. */
  retained: boolean;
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
  /** The cap bucket: `YYYY-Www`, `YYYY-MM`, or `none` for a kind with no cap. */
  bucket: string;
  configVersion: number;
  /** Place copied from the causing tick. All null for community rows. */
  boardType: string | null;
  layoutId: number | null;
  boardId: number | null;
  gymId: number | null;
  /** The canonical climb. */
  climbUuid: string | null;
  tickUuid: string | null;
};

/** A ledger row as read back from `contribution_points`. */
export type ExistingRow = DesiredRow & {
  id: number;
  revokedAt: Date | null;
  revokeReason: ContributionRevokeReason | null;
};
