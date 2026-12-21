import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from '../auth/users';
import { tickStatusEnum } from './ascents';

/**
 * Contribution points (#8409): points toward a climber's rung. They follow the
 * boardsesh-science karma reward model: the climber's own climbing (an active
 * week, first sends and their grade bonus), setting (other climbers' first
 * sends of their climbs), help (ratings and beta, the karma subset) and invites.
 *
 * One exclusive backend worker (`contribution-points` queue) is the only
 * writer of every table here. It reads tick changes from `logbook_changes` and
 * the keys other writers drop in `contribution_dirty`, replans the affected
 * groups from facts and writes the difference. All six tables are backend-only:
 * the web role can neither read nor write them (`BACKEND_ONLY_PARTNER_TABLES`).
 */

/**
 * The ledger. A row is never repriced in place and never deleted: when its
 * value or date changes, the live row is revoked as `superseded` and a new row
 * is inserted. Rows only disappear when the earner's account is deleted.
 *
 * - `actor_id` is the climber whose action caused the row (the sender, rater
 *   or invitee). No foreign key: when that account is deleted the worker
 *   revokes the row and clears `actor_id`, `tick_uuid` and `source_id`, so the
 *   earner keeps a "Send removed" row that points at nobody.
 * - `board_type`, `layout_id`, `board_id` and `gym_id` place the row for the
 *   per-board and per-gym standings. The two ids are copied from the causing
 *   tick's `reporting_board_id` / `reporting_gym_id`, with no foreign key, like
 *   the tick's own columns. Community rows have no place and never rank.
 * - `earned_at` is server time, copied from the fact's `created_at` (already
 *   timestamptz), never the client's `climbed_at`.
 * - `revoke_reason` is set exactly when `revoked_at` is, so a restore clears
 *   both in the same UPDATE.
 * - `config_version` is the price version that valued the row.
 * - `bucket` is the cap window the row was counted in: an ISO week
 *   (`2026-W51`) or a UTC month (`2026-12`) of server time, or `none` for a
 *   kind with no cap. A replan of one window scopes the earner's rows by
 *   (`user_id`, kind family, `bucket`), never by `earned_at`, because a late
 *   rating field keeps its bundle's week. A bucket change supersedes the row.
 */
export const contributionPoints = pgTable(
  'contribution_points',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    actorId: text('actor_id'),
    boardType: text('board_type'),
    layoutId: integer('layout_id'),
    boardId: bigint('board_id', { mode: 'number' }),
    gymId: bigint('gym_id', { mode: 'number' }),
    climbUuid: text('climb_uuid'),
    tickUuid: text('tick_uuid'),
    /** e.g. `climb_first_send`, `help_rating_quality`, `setting_early`. */
    kind: text('kind').notNull(),
    /** `climbing` | `setting` | `help` | `community`. */
    category: text('category').notNull(),
    sourceType: text('source_type').notNull(),
    /** What the row is for within its kind, e.g. `board:climb:sender`. */
    sourceId: text('source_id').notNull(),
    bucket: text('bucket').notNull(),
    points: smallint('points').notNull(),
    configVersion: integer('config_version').notNull(),
    earnedAt: timestamp('earned_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokeReason: text('revoke_reason'),
  },
  (table) => [
    // One live row per earner, kind and source. Revoked rows stay as history.
    uniqueIndex('contribution_points_live_source_idx')
      .on(table.userId, table.kind, table.sourceId)
      .where(sql`${table.revokedAt} IS NULL`),
    // A cap window's replan: the earner's live rows of a kind with a bucket.
    index('contribution_points_live_bucket_idx')
      .on(table.userId, table.kind, table.bucket)
      .where(sql`${table.revokedAt} IS NULL`),
    // History and "points this month": a range read per earner, newest first.
    index('contribution_points_user_earned_idx').on(table.userId, table.earnedAt.desc().nullsFirst()),
    index('contribution_points_climb_idx').on(table.boardType, table.climbUuid),
    index('contribution_points_actor_idx').on(table.actorId),
    index('contribution_points_tick_idx').on(table.tickUuid),
    check('contribution_points_points_check', sql`${table.points} > 0`),
    check('contribution_points_category_check', sql`${table.category} IN ('climbing', 'setting', 'help', 'community')`),
    check('contribution_points_bucket_check', sql`${table.bucket} ~ '^([0-9]{4}-W[0-9]{2}|[0-9]{4}-[0-9]{2}|none)$'`),
    check(
      'contribution_points_revoke_reason_check',
      sql`(${table.revokedAt} IS NULL) = (${table.revokeReason} IS NULL)`,
    ),
  ],
);

/**
 * Each earner's live totals, written in the same transaction as the ledger
 * rows that change them. `lifetime_points` is the sum of the four categories
 * and drives the rung. `help_points` is karma (#8422): climbing, setting and
 * invites count toward the rung only. "Points this month" is not stored: it is
 * a range read on `contribution_points (user_id, earned_at)`.
 */
export const contributionTotals = pgTable('contribution_totals', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  lifetimePoints: integer('lifetime_points').default(0).notNull(),
  climbingPoints: integer('climbing_points').default(0).notNull(),
  helpPoints: integer('help_points').default(0).notNull(),
  settingPoints: integer('setting_points').default(0).notNull(),
  communityPoints: integer('community_points').default(0).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

/**
 * Every live native tick of any status (attempt, flash or send) that is not
 * Kilter-detached, copied narrow so the planners read one small table:
 * `boardsesh_ticks` has no index for the `(user, server time)` and
 * `(canonical climb, angle, server time)` reads, and adding one would cost
 * every tick write. Attempts are here because an active week counts them.
 *
 * Imported (non-native) sends are not copied. They never earn, but they block
 * a later native first send, so the planners read them live from
 * `boardsesh_ticks` through its user-keyed indexes. Copying them would hold
 * about 506,000 more rows: the replica size gate measured about 370 MB with
 * them and about 100 MB without, against a 250 MB budget.
 *
 * No foreign keys, like `logbook_changes`: deleting an account cascades its
 * ticks, and the worker still needs each deleted tick's climb to replan it.
 * The worker deletes a fact once it has processed that tick's delete change.
 *
 * - `tick_id` is `boardsesh_ticks.id`. It breaks ties in both orders: the
 *   pick order `(climbed_at, tick_id)` that chooses a first send, and the
 *   server order `(created_at, tick_id)` that dates and caps it.
 * - `canonical_climb_uuid` is `climb_uuid` resolved through
 *   `board_climb_aliases`, computed when the fact is written. Every source id
 *   and group key uses it; `climb_uuid` stays the climb the tick was logged on.
 * - `difficulty` is the climber's own grade. A tick with `quality` or
 *   `difficulty` is a rating.
 * - No grade columns: strength is priced from the climb's current grade, read
 *   when the planner runs, as the science model does.
 *
 * Times are timestamptz. The tick's `created_at` and `climbed_at` are
 * timestamp without time zone holding UTC wall-clock, so the upsert converts
 * them once with `AT TIME ZONE 'UTC'`, never by implicit cast, which would
 * read them in the session TimeZone. Readers then compare instants directly.
 * `layout_id` comes from the climb; `board_id` and `gym_id` from the tick's
 * `reporting_board_id` / `reporting_gym_id`; `time_precision` from its
 * `reporting_time_precision`.
 */
export const contributionTickFacts = pgTable(
  'contribution_tick_facts',
  {
    tickUuid: text('tick_uuid').primaryKey(),
    tickId: bigint('tick_id', { mode: 'number' }).notNull(),
    userId: text('user_id').notNull(),
    boardType: text('board_type').notNull(),
    layoutId: integer('layout_id'),
    boardId: bigint('board_id', { mode: 'number' }),
    gymId: bigint('gym_id', { mode: 'number' }),
    climbUuid: text('climb_uuid').notNull(),
    canonicalClimbUuid: text('canonical_climb_uuid').notNull(),
    angle: integer('angle').notNull(),
    status: tickStatusEnum('status').notNull(),
    quality: integer('quality'),
    difficulty: integer('difficulty'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    climbedAt: timestamp('climbed_at', { withTimezone: true }).notNull(),
    timePrecision: text('time_precision').$type<'instant' | 'day'>(),
  },
  (table) => [
    // Rating opportunities, scarcity and "wanted" sender counts at a climb
    // and angle; the canonical prefix serves `climb_state` and alias re-syncs.
    index('contribution_tick_facts_canonical_angle_idx').on(
      table.boardType,
      table.canonicalClimbUuid,
      table.angle,
      table.createdAt,
    ),
    // A climber's week: participation, first sends and rating bundles.
    index('contribution_tick_facts_user_created_idx').on(table.userId, table.createdAt),
    // A climber's native history on one climb, which picks the first send.
    index('contribution_tick_facts_user_canonical_idx').on(table.userId, table.boardType, table.canonicalClimbUuid),
  ],
);

/**
 * The outbox for writers other than ticks (privacy, moderation, beta, account
 * deletion). A writer upserts its group key in its own transaction:
 * `INSERT … ON CONFLICT (group_key) DO UPDATE SET seq = nextval(…)`. The worker
 * deletes a key only where `seq` still equals what it read, so a write that
 * commits during a replan keeps its key for the next run.
 */
export const contributionDirty = pgTable('contribution_dirty', {
  groupKey: text('group_key').primaryKey(),
  seq: bigserial('seq', { mode: 'number' }).notNull(),
  reason: text('reason').notNull(),
});

/**
 * The worker's single cursor row over `logbook_changes`, in the same shape as
 * `partner_webhook_feed_state`. A changed `feed_generation`, or a cursor behind
 * the feed's 90-day prune, starts a full rebuild instead of skipping changes.
 * `rebuild_cursor` is where a running rebuild resumes; null when none runs.
 */
export const contributionState = pgTable(
  'contribution_state',
  {
    id: integer('id').default(1).primaryKey(),
    feedGeneration: uuid('feed_generation').notNull(),
    txid: text('txid').default('0').notNull(),
    seq: text('seq').default('0').notNull(),
    rebuildCursor: text('rebuild_cursor'),
    /**
     * Referral milestones are paid only for signups at or before this
     * instant. The hourly run advances it, and the planner and the rebuild
     * read it instead of the clock, so both see the same referrals.
     */
    referralCutoff: timestamp('referral_cutoff', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [check('contribution_state_single_row_check', sql`${table.id} = 1`)],
);

/**
 * Admin vetoes. The planner treats a row matching a ledger row's identity
 * `(user_id, kind, source_id)` as "never earns", so a rebuild keeps the veto.
 * The earner is part of the key because a source can have many earners: every
 * rater at a climb and angle shares one `help_rating_quality` source. `user_id` and
 * `admin_id` have no foreign key so a veto outlives either account.
 */
export const contributionOverrides = pgTable(
  'contribution_overrides',
  {
    userId: text('user_id').notNull(),
    kind: text('kind').notNull(),
    sourceId: text('source_id').notNull(),
    reason: text('reason').notNull(),
    adminId: text('admin_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.kind, table.sourceId] })],
);

export type ContributionPoint = typeof contributionPoints.$inferSelect;
export type ContributionTotals = typeof contributionTotals.$inferSelect;
export type ContributionTickFact = typeof contributionTickFacts.$inferSelect;
