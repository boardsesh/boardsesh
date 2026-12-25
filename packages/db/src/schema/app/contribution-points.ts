import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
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
 * groups from facts and writes the difference. All eight tables are
 * backend-only: the web role can neither read nor write them
 * (`BACKEND_ONLY_PARTNER_TABLES`).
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
 * - `climb_uuid` is the alias-resolved canonical climb (`DesiredRow.climbUuid`),
 *   unlike `contribution_tick_facts.climb_uuid`, which is the logged climb.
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
 *   The check ties the format to the category, so a planner bug that would
 *   leave a row no replan can scope fails the insert instead: community rows
 *   take a month, every other category a week (W01 to W53) or `none`.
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
    // One live invite row per referred account and kind across every inviter,
    // so an invitee is never credited twice even if their inviter changes.
    // The kinds are the referral family of @boardsesh/contribution-points.
    uniqueIndex('contribution_points_referral_once_idx')
      .on(table.kind, table.sourceId)
      .where(
        sql`${table.revokedAt} IS NULL AND ${table.kind} IN ('community_referral_activation', 'community_referral_retention')`,
      ),
    check('contribution_points_points_check', sql`${table.points} > 0`),
    check('contribution_points_category_check', sql`${table.category} IN ('climbing', 'setting', 'help', 'community')`),
    check(
      'contribution_points_bucket_check',
      sql`CASE WHEN ${table.category} = 'community' THEN ${table.bucket} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' ELSE ${table.bucket} ~ '^([0-9]{4}-W(0[1-9]|[1-4][0-9]|5[0-3])|none)$' END`,
    ),
    check(
      'contribution_points_revoke_reason_check',
      sql`(${table.revokedAt} IS NULL) = (${table.revokeReason} IS NULL)`,
    ),
  ],
);

/**
 * Each earner's live totals, written in the same transaction as the ledger
 * rows that change them. `lifetime_points` is the sum of the four categories.
 * The rung shown anywhere comes from `displayedTotals()`, which removes
 * `community_points` below the 5-signup referral display floor
 * (science-alignment 4.4), so never build a rung from `lifetime_points` alone.
 * `help_points` is karma (#8422): climbing, setting and invites count toward
 * the rung only. "Points this month" is not stored: it is a range read on
 * `contribution_points (user_id, earned_at)`.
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
 * Imported (non-native) sends are not facts. The ones that can block a native
 * first send live in `contribution_send_blockers`.
 *
 * No foreign keys, like `logbook_changes`: deleting an account cascades its
 * ticks, and the worker still needs each deleted tick's climb to replan it.
 * The worker deletes a fact once it has processed that tick's delete change.
 *
 * - `tick_id` is `boardsesh_ticks.id`. It breaks ties in both orders: the
 *   pick order `(climbed_at, tick_id)` that chooses a first send, and the
 *   server order `(created_at, tick_id)` that dates and caps it.
 * - `climb_uuid` is the climb the tick was logged on, possibly an alias.
 * - `canonical_climb_uuid` is `climb_uuid` resolved through
 *   `board_climb_aliases`, computed when the fact is written. Every source id
 *   and group key uses it.
 * - `difficulty` is the climber's own grade. A tick with `quality` or
 *   `difficulty` is a rating.
 * - `opinion_managed` copies `boardsesh_ticks.opinion_managed`. On a managed
 *   tick `quality` and `difficulty` may be untouched prefills (the opinion
 *   lives in `board_climb_ratings`), so the planners treat it as no opinion.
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
    opinionManaged: boolean('opinion_managed').notNull().default(false),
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
 * Imported (non-native) flashes and sends that can block a native first send.
 * They never earn, and an imported first send takes no setter rank, so one
 * matters only on a (user, board, canonical climb) that also has a native
 * send fact. The worker keeps every live, not Kilter-detached, non-native
 * send on such a pair here. When a native send fact lands on a new pair, it
 * loads that pair's imports from `boardsesh_ticks` first. An extra row is
 * harmless, so the last native send's delete may leave its blockers.
 *
 * The row is what lets the worker replan after an import changes. A delete
 * change in `logbook_changes` carries only (user, tick), and the tick is gone,
 * so the stored canonical climb names the `climber_climb` and `setter_climb`
 * groups to dirty. A re-pointed or detached import works the same way, and a
 * `canon:` re-sync finds the import here by `canonical_climb_uuid` even when
 * no native fact changes.
 *
 * Size (replica, 22 Dec 2026): 505,796 live non-native sends in all, about
 * 93 MB of heap and 175 MB with both indexes, which with about 100 MB of facts
 * is over the 250 MB budget. 31,106 sit on a (user, logged climb) pair with a
 * native send, about 11 MB. The live load costs one read per climber and
 * board through `boardsesh_ticks_user_board_idx`: 1,338 warm buffers and 5 ms
 * for the heaviest climber's 10,950 ticks. A one-climb read picks
 * `boardsesh_ticks_climb_idx` instead, so PR 3 picks the read and confirms it
 * with `EXPLAIN` on the replica.
 *
 * No foreign keys, for the same reason as the facts. `tick_id` and
 * `climbed_at` (timestamptz, converted like the facts) give the pick order.
 */
export const contributionSendBlockers = pgTable(
  'contribution_send_blockers',
  {
    tickUuid: text('tick_uuid').primaryKey(),
    tickId: bigint('tick_id', { mode: 'number' }).notNull(),
    userId: text('user_id').notNull(),
    boardType: text('board_type').notNull(),
    canonicalClimbUuid: text('canonical_climb_uuid').notNull(),
    climbedAt: timestamp('climbed_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    // A climber's blockers on one climb, read with their native history.
    index('contribution_send_blockers_user_canonical_idx').on(table.userId, table.boardType, table.canonicalClimbUuid),
    // `canon:` re-syncs: every blocker stored on one canonical climb.
    index('contribution_send_blockers_canonical_idx').on(table.boardType, table.canonicalClimbUuid),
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
     * A referral milestone row is written only once its `earned_at`
     * (`signed_up_at` + 7 days for activation, + 28 days for retention) is at
     * or before this instant. The hourly run advances it, and the planner and
     * the rebuild read it instead of the clock, so both see the same referrals.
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

/**
 * The append-only audit of admin vetoes and restores. `contribution_overrides`
 * holds only the veto in force; each change to it adds one row here, so the
 * history survives a restore. Rows are never updated or deleted, with one
 * exception: when a referred account is deleted, the worker rewrites the
 * `source_id` of its referral-family rows here and in `contribution_overrides`,
 * because there `source_id` names a person. The new value never contains the
 * account id: it is `'closed:' || min(id)` over this table's rows for that
 * inviter and invitee, the same token in both tables, so each pair stays
 * distinct and an override still matches its history. No foreign keys, like
 * `contribution_overrides`.
 */
export const contributionOverrideEvents = pgTable(
  'contribution_override_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: text('user_id').notNull(),
    kind: text('kind').notNull(),
    sourceId: text('source_id').notNull(),
    action: text('action').$type<'vetoed' | 'restored'>().notNull(),
    reason: text('reason').notNull(),
    adminId: text('admin_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // One override identity's history, oldest first.
    index('contribution_override_events_identity_idx').on(table.userId, table.kind, table.sourceId, table.createdAt),
    // One invite's audit by the referred account alone (the admin list and the
    // closed-account rewrite), which does not know the inviter.
    index('contribution_override_events_source_idx').on(table.sourceId, table.createdAt),
    check('contribution_override_events_action_check', sql`${table.action} IN ('vetoed', 'restored')`),
  ],
);

export type ContributionPoint = typeof contributionPoints.$inferSelect;
export type ContributionTotals = typeof contributionTotals.$inferSelect;
export type ContributionTickFact = typeof contributionTickFacts.$inferSelect;
export type ContributionSendBlocker = typeof contributionSendBlockers.$inferSelect;
export type ContributionOverrideEvent = typeof contributionOverrideEvents.$inferSelect;
