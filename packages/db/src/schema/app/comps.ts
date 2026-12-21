import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { users } from '../auth/users';
import { userBoards } from './boards';
import { gyms } from './gyms';

/**
 * Gym competitions on one board (epic #8916, docs/product/gym-comps.md).
 *
 * A comp is its own object, outside board sessions: one event on one board of
 * one gym. It holds categories (one angle, an ordered ladder of rungs, lives),
 * each category holds divisions (a podium with its own start rung) and
 * entrants, and scoring is an append-only stream of events per category.
 *
 * The value lists below are the ones in the epic's contracts, written out. The
 * GraphQL enums in `@boardsesh/shared-schema` (schema/comps.ts) use the same
 * lowercase values, so no resolver maps between them.
 */

export const compStatusEnum = pgEnum('comp_status', ['draft', 'scheduled', 'live', 'finished', 'cancelled']);

/** `finished` may return to `live`; `published` makes the results final. */
export const compCategoryStatusEnum = pgEnum('comp_category_status', [
  'draft',
  'ready',
  'live',
  'paused',
  'finished',
  'published',
]);

/** One format in v1. The column exists so a league or scramble format can join later. */
export const compCategoryFormatEnum = pgEnum('comp_category_format', ['ladder_knockout']);

export const compRungStateEnum = pgEnum('comp_rung_state', ['pending', 'live', 'done', 'skipped']);

export const compEntrantStatusEnum = pgEnum('comp_entrant_status', [
  'registered',
  'checked_in',
  'no_show',
  'withdrawn',
]);

/** Gym owners, admins and editors are hosts without a row. */
export const compStaffRoleEnum = pgEnum('comp_staff_role', ['host', 'judge']);

export const compScoreEventKindEnum = pgEnum('comp_score_event_kind', [
  'top',
  'fall',
  'withdraw',
  'void',
  'rung_swapped',
  'rung_skipped',
]);

/**
 * One comp on one board of one gym. `revision` goes up on every write to the
 * row or to its list of categories, so control moves can compare and set.
 */
export const comps = pgTable(
  'comps',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    uuid: text('uuid').notNull().unique(),
    gymId: bigint('gym_id', { mode: 'number' })
      .notNull()
      .references(() => gyms.id, { onDelete: 'cascade' }),
    // Fixed at creation: the ladder's climbs are checked against this board.
    boardId: bigint('board_id', { mode: 'number' })
      .notNull()
      .references(() => userBoards.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description'),
    // The gym's own sign-up page. Boardsesh takes no money and keeps no waitlist.
    registrationUrl: text('registration_url'),
    // When the comp is planned to start. Start times slip, so nothing starts on it.
    startsAt: timestamp('starts_at', { withTimezone: true }),
    status: compStatusEnum('status').notNull().default('draft'),
    revision: integer('revision').notNull().default(0),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // The gym's comps, newest first.
    index('comps_gym_starts_idx').on(table.gymId, table.startsAt),
    // The comp on a board (lead-up capsule, lock), skipping ones that are over.
    index('comps_board_active_idx')
      .on(table.boardId)
      .where(sql`${table.status} IN ('draft', 'scheduled', 'live')`),
  ],
);

/**
 * One category: an angle, an ordered ladder, 1 to 5 lives. `revision` goes up
 * on every write to the category or to its divisions, rungs and entrants.
 * `last_event_seq` is the counter that stamps `comp_score_events.seq`.
 */
export const compCategories = pgTable(
  'comp_categories',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    uuid: text('uuid').notNull().unique(),
    compId: bigint('comp_id', { mode: 'number' })
      .notNull()
      .references(() => comps.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    angle: integer('angle').notNull(),
    lives: smallint('lives').notNull().default(3),
    format: compCategoryFormatEnum('format').notNull().default('ladder_knockout'),
    status: compCategoryStatusEnum('status').notNull().default('draft'),
    // Order inside the comp, from 1.
    position: integer('position').notNull(),
    plannedStartAt: timestamp('planned_start_at', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    revision: integer('revision').notNull().default(0),
    lastEventSeq: integer('last_event_seq').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('comp_categories_comp_position_idx').on(table.compId, table.position),
    check('comp_categories_lives_check', sql`${table.lives} BETWEEN 1 AND 5`),
  ],
);

/** A podium inside a category. Its entrants climb from `start_rung_position` up. */
export const compDivisions = pgTable(
  'comp_divisions',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    uuid: text('uuid').notNull().unique(),
    categoryId: bigint('category_id', { mode: 'number' })
      .notNull()
      .references(() => compCategories.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    // A rung position (from 1) in the category's ladder.
    startRungPosition: integer('start_rung_position').notNull().default(1),
    // Order inside the category, from 1.
    position: integer('position').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('comp_divisions_category_idx').on(table.categoryId, table.position),
    check('comp_divisions_start_rung_check', sql`${table.startRungPosition} >= 1`),
  ],
);

/**
 * One rung: one climb, copied from a playlist when it was imported, so a later
 * edit to the playlist never changes the comp. The angle is the category's.
 * A spare (`spare_of_rung_id` set) shares the position of the rung it stands in
 * for and is off the ladder until a `rung_swapped` event puts it on.
 */
export const compRungs = pgTable(
  'comp_rungs',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    uuid: text('uuid').notNull().unique(),
    categoryId: bigint('category_id', { mode: 'number' })
      .notNull()
      .references(() => compCategories.id, { onDelete: 'cascade' }),
    // From 1. Contiguous over the rungs that are not spares.
    position: integer('position').notNull(),
    // No foreign key: the rung is a snapshot and outlives the catalogue row.
    climbUuid: text('climb_uuid').notNull(),
    mirrored: boolean('mirrored').notNull().default(false),
    gradeLabel: text('grade_label'),
    spareOfRungId: bigint('spare_of_rung_id', { mode: 'number' }).references((): AnyPgColumn => compRungs.id, {
      onDelete: 'cascade',
    }),
    state: compRungStateEnum('state').notNull().default('pending'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('comp_rungs_category_position_idx').on(table.categoryId, table.position)],
);

/**
 * One climber in one category. Hosts type the screen name (at most 16
 * characters) and confirm `name_consent` before it is shown on gym screens.
 * `user_id` stays null for typed entries until a climber claims one.
 */
export const compEntrants = pgTable(
  'comp_entrants',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    uuid: text('uuid').notNull().unique(),
    categoryId: bigint('category_id', { mode: 'number' })
      .notNull()
      .references(() => compCategories.id, { onDelete: 'cascade' }),
    // No cascade: a division with entrants is refused, never emptied.
    divisionId: bigint('division_id', { mode: 'number' })
      .notNull()
      .references(() => compDivisions.id),
    screenName: text('screen_name').notNull(),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    nameConsent: boolean('name_consent').notNull().default(false),
    // From 1. Contiguous inside the category.
    runningOrder: integer('running_order').notNull(),
    status: compEntrantStatusEnum('status').notNull().default('registered'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('comp_entrants_category_order_idx').on(table.categoryId, table.runningOrder),
    index('comp_entrants_division_idx').on(table.divisionId),
    index('comp_entrants_user_idx')
      .on(table.userId)
      .where(sql`${table.userId} IS NOT NULL`),
    // One account, one entry per category: claiming an entry (slice 8) relies on it.
    uniqueIndex('comp_entrants_category_user_idx')
      .on(table.categoryId, table.userId)
      .where(sql`${table.userId} IS NOT NULL`),
    check('comp_entrants_screen_name_check', sql`char_length(${table.screenName}) BETWEEN 1 AND 16`),
  ],
);

/** Judges (and hosts beyond the gym's own staff) invited to one comp. */
export const compStaff = pgTable(
  'comp_staff',
  {
    compId: bigint('comp_id', { mode: 'number' })
      .notNull()
      .references(() => comps.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: compStaffRoleEnum('role').notNull(),
    invitedBy: text('invited_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.compId, table.userId] }),
    // The comps a user helps run.
    index('comp_staff_user_idx').on(table.userId),
  ],
);

/**
 * The scoring record, append-only: nothing is updated or deleted. `id` is the
 * uuid the judge's phone made, so a retried write lands once. `seq` is stamped
 * by the server from `comp_categories.last_event_seq`. A `void` cancels
 * `target_event_id`; voiding a void restores the original.
 */
export const compScoreEvents = pgTable(
  'comp_score_events',
  {
    id: text('id').primaryKey(),
    categoryId: bigint('category_id', { mode: 'number' })
      .notNull()
      .references(() => compCategories.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    kind: compScoreEventKindEnum('kind').notNull(),
    // Null for rung events (`rung_swapped`, `rung_skipped`).
    entrantId: bigint('entrant_id', { mode: 'number' }).references(() => compEntrants.id),
    rungId: bigint('rung_id', { mode: 'number' })
      .notNull()
      .references(() => compRungs.id),
    targetEventId: text('target_event_id').references((): AnyPgColumn => compScoreEvents.id),
    recordedBy: text('recorded_by').references(() => users.id, { onDelete: 'set null' }),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // Serves every read of a category's events in order.
    uniqueIndex('comp_score_events_category_seq_idx').on(table.categoryId, table.seq),
    check('comp_score_events_void_target_check', sql`(${table.kind} = 'void') = (${table.targetEventId} IS NOT NULL)`),
    check(
      'comp_score_events_entrant_check',
      sql`${table.kind} NOT IN ('top', 'fall', 'withdraw') OR ${table.entrantId} IS NOT NULL`,
    ),
  ],
);

/**
 * What the comp logbook writer wrote (docs/product/gym-comps.md, "Logbook
 * ticks"): one row per `boardsesh_ticks` row it made, for one entrant and one
 * rung. It is how the writer knows a tick is its own and untouched:
 *
 * - `content_stamp` is the tick's `COALESCE(edited_at, updated_at)` right after
 *   the writer's last write. The 0374 trigger moves `edited_at` on every content
 *   change and never on a session regroup or a sync stamp, so a different value
 *   later means someone else (the climber) changed the tick: the writer leaves
 *   it alone for good.
 * - A row whose tick is gone means the climber deleted it: the writer never
 *   writes it again. Only the writer's own removal drops the row.
 *
 * `recorded_by` is who recorded the go the tick was dated from. It stays here,
 * off the tick, so no tick shape (GraphQL, partner API, offline pull, exports)
 * can carry a judge's identity.
 */
export const compLogbookTicks = pgTable(
  'comp_logbook_ticks',
  {
    tickUuid: text('tick_uuid').primaryKey(),
    entrantId: bigint('entrant_id', { mode: 'number' })
      .notNull()
      .references(() => compEntrants.id, { onDelete: 'cascade' }),
    rungId: bigint('rung_id', { mode: 'number' })
      .notNull()
      .references(() => compRungs.id, { onDelete: 'cascade' }),
    // The climber the tick belongs to. Deleting the account deletes their ticks and these rows.
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    recordedBy: text('recorded_by').references(() => users.id, { onDelete: 'set null' }),
    // Same type as boardsesh_ticks.edited_at / updated_at, so the two compare exactly.
    contentStamp: timestamp('content_stamp', { mode: 'string' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('comp_logbook_ticks_entrant_rung_idx').on(table.entrantId, table.rungId),
    index('comp_logbook_ticks_user_idx').on(table.userId),
  ],
);

export type CompRow = typeof comps.$inferSelect;
export type CompCategoryRow = typeof compCategories.$inferSelect;
export type CompDivisionRow = typeof compDivisions.$inferSelect;
export type CompRungRow = typeof compRungs.$inferSelect;
export type CompEntrantRow = typeof compEntrants.$inferSelect;
export type CompStaffRow = typeof compStaff.$inferSelect;
export type CompScoreEventRow = typeof compScoreEvents.$inferSelect;
export type CompLogbookTickRow = typeof compLogbookTicks.$inferSelect;
