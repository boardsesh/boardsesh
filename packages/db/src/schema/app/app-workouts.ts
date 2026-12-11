import { sql } from 'drizzle-orm';
import { pgTable, text, timestamp, jsonb, integer, boolean, index, uniqueIndex, primaryKey } from 'drizzle-orm/pg-core';
import { oauthClient, oauthConnections } from '../auth/partner-oauth';
import { users } from '../auth/users';
import { boardSessions } from './sessions';

/** A partner's plan and its connection generation, one workout per climber/session. */
export const appWorkouts = pgTable(
  'app_workouts',
  {
    id: text('id').primaryKey(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    connectionId: text('connection_id')
      .notNull()
      .references(() => oauthConnections.id, { onDelete: 'cascade' }),
    connectionGeneration: integer('connection_generation').notNull(),
    externalRef: text('external_ref').notNull(),
    title: text('title').notNull(),
    spec: jsonb('spec').notNull(),
    planSnapshot: jsonb('plan_snapshot'),
    status: text('status').notNull().default('created'),
    sessionId: text('session_id').references(() => boardSessions.id, { onDelete: 'restrict' }),
    openedByMismatch: boolean('opened_by_mismatch').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    openedAt: timestamp('opened_at', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    /**
     * When it finished: ended or auto-closed, or, for a workout that never ran
     * (cancelled, expired, unstarted revoked), when it stopped. Retention
     * scrubs those 7 days after this (`expireAppWorkoutBatch`).
     */
    completedAt: timestamp('completed_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /**
     * When retention removed the workout's text (notes and each block's label,
     * instructions and reference). The row, its status and externalRef stay.
     */
    scrubbedAt: timestamp('scrubbed_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('app_workouts_external_ref_idx').on(table.clientId, table.userId, table.externalRef),
    uniqueIndex('app_workouts_session_user_idx').on(table.sessionId, table.userId),
    index('app_workouts_connection_status_idx').on(table.connectionId, table.status),
    index('app_workouts_app_user_status_idx').on(table.clientId, table.userId, table.status),
    index('app_workouts_expiry_idx').on(table.status, table.expiresAt),
    // Only workouts retention may still scrub: it leaves the index once scrubbed.
    index('app_workouts_retention_idx')
      .on(table.completedAt)
      .where(
        sql`${table.scrubbedAt} IS NULL AND ${table.sessionId} IS NULL AND ${table.startedAt} IS NULL AND ${table.status} IN ('cancelled', 'expired', 'revoked')`,
      ),
    // Finished workouts by climber, for re-sending workout.completed when results change.
    index('app_workouts_finished_user_idx')
      .on(table.userId, table.completedAt)
      .where(sql`${table.status} IN ('completed', 'auto_closed')`),
  ],
);

/** Independent retention lets a key be reused after its documented 24-hour lifetime. */
export const appWorkoutRequests = pgTable(
  'app_workout_requests',
  {
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    bodyHash: text('body_hash').notNull(),
    response: jsonb('response').notNull(),
    connectionGeneration: integer('connection_generation').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.clientId, table.userId, table.key] }),
    index('app_workout_requests_expiry_idx').on(table.expiresAt),
  ],
);
