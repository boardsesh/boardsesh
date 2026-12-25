import { pgTable, boolean, text, integer, bigint, bigserial, timestamp, index, uniqueIndex } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { users } from '../auth/users';
import { boardSessions } from './sessions';
import { userBoards } from './boards';

/**
 * board_climb_events — the durable "what was on the wall" stream.
 *
 * Distinct from `boardsesh_ticks` (a climber's deliberate logbook entry, with
 * flash/send/attempt status): this records every climb that was actually pushed
 * to a board's LEDs, regardless of whether anyone logged it. It survives past
 * the 1-week Redis presence window (BOARD_HISTORY_TTL) and is the substrate
 * for "what was on last" and future board leaderboards/competitions.
 *
 * Writes are dwell-gated: a member's sends are only persisted once they've had
 * sustained presence on the board for ~60s, so app-swiping noise doesn't land
 * here (the live Redis feed still shows everything). The display fields
 * (name/grade/setter/frames) are snapshotted at push time so history doesn't
 * drift when the catalog is later edited.
 */
export const boardClimbEvents = pgTable(
  'board_climb_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    boardId: bigint('board_id', { mode: 'number' })
      .notNull()
      .references(() => userBoards.id, { onDelete: 'cascade' }),
    boardType: text('board_type').notNull(),
    // Imported displays are history only, never proof of a Boardsesh LED write.
    source: text('source').default('boardsesh').notNull(),
    externalOccurrenceKey: text('external_occurrence_key'),
    externalDisplayName: text('external_display_name'),
    climbUuid: text('climb_uuid').notNull(),
    // Upstream Aurora displays do not carry an angle; viewers supply their current angle.
    angle: integer('angle'),
    // The member whose phone wrote the frames. Nullable so deleting a user
    // doesn't erase the board's history.
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    // Active session when the display occurred; null for a solo display.
    // Legacy unscoped events have unknown privacy and stay anonymous to others.
    identityPolicyVersion: integer('identity_policy_version').default(0).notNull(),
    sessionId: text('session_id').references(() => boardSessions.id, { onDelete: 'set null' }),
    // Per-board monotonic sequence (reused from the live Redis feed) — gives
    // cross-instance ordering and a natural idempotency key with boardId.
    seq: bigint('seq', { mode: 'number' }).notNull(),
    // Snapshots captured at push time (the catalog may change later).
    frames: text('frames'),
    name: text('name'),
    grade: text('grade'),
    setter: text('setter'),
    // Non-null only for reports that captured the original board and its gym
    // under the sequence reservation lock. A null gym then means unlinked.
    reportingBoardId: bigint('reporting_board_id', { mode: 'number' }),
    reportingGymId: bigint('reporting_gym_id', { mode: 'number' }),
    reportingMirrored: boolean('reporting_mirrored'),
    confirmedAt: timestamp('confirmed_at', { mode: 'string' }).notNull(),
    createdAt: timestamp('created_at', { mode: 'string' }).defaultNow().notNull(),
  },
  (table) => ({
    // Keyset paging + double-flush idempotency (onConflictDoNothing target).
    boardSeqUnique: uniqueIndex('board_climb_events_board_seq_unique').on(table.boardId, table.seq),
    externalOccurrenceUnique: uniqueIndex('board_climb_events_external_occurrence_unique').on(
      table.source,
      table.externalOccurrenceKey,
    ),
    // "Recent sends for a board" / "what's on board X now" (LIMIT 1) and the
    // (confirmed_at, seq) keyset history page. Serves either DESC scan.
    chronologicalIdx: index('board_climb_events_chronological_idx').on(table.boardId, table.confirmedAt, table.seq),
    // Candidate-scoped first-recorded lookups short-circuit on one prior display.
    reportingActorTimeIdx: index('board_climb_events_reporting_actor_time_idx')
      .on(table.boardId, table.userId, table.confirmedAt)
      .where(sql`${table.source} = 'boardsesh' AND ${table.userId} IS NOT NULL`),
    // Referral qualification follows a climber across boards.
    climberTimeIdx: index('board_climb_events_climber_time_idx')
      .on(table.userId, table.confirmedAt)
      .where(sql`${table.source} = 'boardsesh' AND ${table.userId} IS NOT NULL`),
    // Session recap: every climb on the wall during a session.
    sessionIdx: index('board_climb_events_session_idx').on(table.sessionId),
  }),
);

export type BoardClimbEvent = typeof boardClimbEvents.$inferSelect;
export type NewBoardClimbEvent = typeof boardClimbEvents.$inferInsert;
