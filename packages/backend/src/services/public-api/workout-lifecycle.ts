import { and, asc, eq, exists, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { CreateWorkoutSchema, FINISHED_WORKOUT_RETENTION_DAYS } from '@boardsesh/public-api';
import { appWorkouts, appWorkoutRequests, boardSessions } from '@boardsesh/db/schema';
import { users } from '@boardsesh/db/schema/auth';
import type { PartnerDatabase } from '../../auth/partner/tables';
import { lockPartnerConnection } from '../../auth/partner/locks';
import type { Database } from '../../db/client';
import { enqueuePartnerWebhookEvent } from '../partner-webhooks/events';
import { lockAppWorkoutSession, type AppWorkoutRow } from './workouts';

/** Lock the whole party before any connection; an app owner may also be a participant. */
export async function lockSessionAppWorkoutUsers(transaction: PartnerDatabase, sessionIds: string[]): Promise<void> {
  if (sessionIds.length === 0) {
    return;
  }
  await transaction
    .select({ id: users.id })
    .from(users)
    .where(
      inArray(
        users.id,
        transaction
          .select({ userId: appWorkouts.userId })
          .from(appWorkouts)
          .where(and(inArray(appWorkouts.sessionId, sessionIds), eq(appWorkouts.status, 'started'))),
      ),
    )
    .orderBy(asc(users.id))
    .for('share');
}

function guestWorkout(database: PartnerDatabase, sessionId: string, userId: string) {
  return and(
    eq(appWorkouts.userId, userId),
    exists(
      database
        .select({ id: boardSessions.id })
        .from(boardSessions)
        .where(
          and(
            eq(boardSessions.id, sessionId),
            or(isNull(boardSessions.createdByUserId), ne(boardSessions.createdByUserId, userId)),
          ),
        ),
    ),
  );
}

/**
 * A detached socket can acknowledge a lost reply without repeating a write.
 * A guest's workout must have finished. A creator's stays open across Leave.
 */
export async function canConfirmWorkoutLeave(database: Database, sessionId: string, userId: string): Promise<boolean> {
  const [workout] = await database
    .select({ id: appWorkouts.id })
    .from(appWorkouts)
    .innerJoin(boardSessions, eq(boardSessions.id, appWorkouts.sessionId))
    .where(
      and(
        eq(appWorkouts.sessionId, sessionId),
        eq(appWorkouts.userId, userId),
        or(eq(boardSessions.createdByUserId, userId), eq(appWorkouts.status, 'completed')),
      ),
    );
  return !!workout;
}

/** Use the same session transaction and lock order as a host ending the room. */
export async function finishGuestWorkouts(database: Database, sessionId: string, userId: string) {
  return database.transaction(async (sessionTransaction) => {
    // Bound contention with End so the guest can retry a blocked Leave.
    await sessionTransaction.execute(
      sql`select set_config('lock_timeout', '2s', true),
                 set_config('statement_timeout', '5s', true),
                 set_config('idle_in_transaction_session_timeout', '10s', true)`,
    );
    const transaction = sessionTransaction as unknown as PartnerDatabase;
    const workouts = await lockSessionAppWorkouts(transaction, sessionId, userId);
    await completeSessionAppWorkouts(transaction, workouts, 'completed', new Date());
    return workouts;
  });
}

/** Run before locking/updating the session, using the caller's existing pool/transaction. */
export async function lockSessionAppWorkouts(
  transaction: PartnerDatabase,
  sessionId: string,
  guestUserId?: string,
): Promise<AppWorkoutRow[]> {
  await lockAppWorkoutSession(transaction, sessionId);
  // A confirmed Leave only takes the guest's own locks (in lockPartnerConnection).
  // End and the inactivity sweep must establish the whole party's lock order.
  if (guestUserId === undefined) {
    await lockSessionAppWorkoutUsers(transaction, [sessionId]);
  }
  const guestOnly = guestUserId === undefined ? undefined : guestWorkout(transaction, sessionId, guestUserId);
  const candidates = await transaction
    .select()
    .from(appWorkouts)
    .where(and(eq(appWorkouts.sessionId, sessionId), eq(appWorkouts.status, 'started'), guestOnly))
    .orderBy(asc(appWorkouts.userId), asc(appWorkouts.clientId));
  const locked: AppWorkoutRow[] = [];
  for (const candidate of candidates) {
    const connection = await lockPartnerConnection(transaction, candidate.userId, candidate.clientId);
    if (!connection || connection.revokedAt || connection.generation !== candidate.connectionGeneration) {
      continue;
    }
    const [workout] = await transaction
      .select()
      .from(appWorkouts)
      .where(and(eq(appWorkouts.id, candidate.id), eq(appWorkouts.status, 'started')))
      .for('update');
    if (workout) {
      locked.push(workout);
    }
  }
  return locked;
}

export async function completeSessionAppWorkouts(
  transaction: PartnerDatabase,
  workouts: AppWorkoutRow[],
  completion: 'completed' | 'auto_closed',
  now: Date,
): Promise<void> {
  for (const workout of workouts) {
    const updated = await transaction
      .update(appWorkouts)
      .set({ status: completion, completedAt: now })
      .where(and(eq(appWorkouts.id, workout.id), eq(appWorkouts.status, 'started')))
      .returning({ id: appWorkouts.id });
    if (updated.length) {
      await enqueuePartnerWebhookEvent(transaction, {
        clientId: workout.clientId,
        connectionId: workout.connectionId,
        connectionGeneration: workout.connectionGeneration,
        type: 'workout.completed',
        workoutId: workout.id,
        occurredAt: now,
      });
    }
  }
}

const DAY_MS = 86_400_000;

/** Rows one maintenance step touches in one transaction. */
export const APP_WORKOUT_MAINTENANCE_BATCH = 1000;

/** What one maintenance pass did; a full batch means more may be waiting. */
export interface AppWorkoutMaintenanceBatch {
  expired: number;
  receipts: number;
  stamped: number;
  scrubbed: number;
}

/**
 * Stopped before they ever ran and not scrubbed yet: no session and no start,
 * so no results to keep, and changing one fires no session change (the
 * trigger logs only a row with a session). Exactly the rows in
 * `app_workouts_retention_idx`. A workout that started keeps its text.
 */
const STOPPED_WITHOUT_RUNNING = and(
  isNull(appWorkouts.scrubbedAt),
  isNull(appWorkouts.sessionId),
  isNull(appWorkouts.startedAt),
  inArray(appWorkouts.status, ['cancelled', 'expired', 'revoked']),
);

export async function expireAppWorkouts(transaction: PartnerDatabase, now = new Date()): Promise<number> {
  return (await expireAppWorkoutBatch(transaction, now)).expired;
}

/**
 * The spec a scrubbed workout keeps: its reference, title, schedule, board
 * hint and each block's type and numbers. Its notes and each block's label,
 * instructions and reference go. Still a valid `CreateWorkout`, so reads and
 * the `409` for its reference answer as before. A spec that no longer parses
 * is left as it is.
 */
export function scrubbedWorkoutSpec(stored: unknown): unknown {
  const parsed = CreateWorkoutSchema.safeParse(stored);
  if (!parsed.success) {
    return stored;
  }
  const { notes: _notes, blocks, ...kept } = parsed.data;
  return {
    ...kept,
    blocks: blocks.map(({ label: _label, instructions: _instructions, externalRef: _externalRef, ...block }) => block),
  };
}

/**
 * One bounded pass: expire unstarted workouts past `expiresAt` and delete
 * idempotency receipts past their 24 hours. With `retention`
 * (`PARTNER_WORKOUT_RETENTION=on`), also scrub workouts that stopped without
 * running: `completed_at` doubles as when such a workout stopped. Cancel
 * stamps it, and this pass stamps an expiry or a revocation (written by the
 * connection trigger) the first time it sees one. Rows stamped more than
 * {@link FINISHED_WORKOUT_RETENTION_DAYS} days ago lose their text; the row,
 * its status and its externalRef stay.
 */
export async function expireAppWorkoutBatch(
  transaction: PartnerDatabase,
  now = new Date(),
  { retention = false }: { retention?: boolean } = {},
): Promise<AppWorkoutMaintenanceBatch> {
  const candidates = await transaction
    .select({ id: appWorkouts.id })
    .from(appWorkouts)
    .where(and(inArray(appWorkouts.status, ['created', 'opened']), lte(appWorkouts.expiresAt, now)))
    .orderBy(asc(appWorkouts.expiresAt), asc(appWorkouts.id))
    .limit(APP_WORKOUT_MAINTENANCE_BATCH)
    .for('update', { skipLocked: true });
  const expired = candidates.length
    ? await transaction
        .update(appWorkouts)
        .set({ status: 'expired' })
        .where(
          inArray(
            appWorkouts.id,
            candidates.map((workout) => workout.id),
          ),
        )
        .returning({ id: appWorkouts.id })
    : [];
  const requests = await transaction
    .select({ clientId: appWorkoutRequests.clientId, userId: appWorkoutRequests.userId, key: appWorkoutRequests.key })
    .from(appWorkoutRequests)
    .where(lte(appWorkoutRequests.expiresAt, now))
    .orderBy(asc(appWorkoutRequests.expiresAt))
    .limit(APP_WORKOUT_MAINTENANCE_BATCH)
    .for('update', { skipLocked: true });
  if (requests.length) {
    await transaction
      .delete(appWorkoutRequests)
      .where(
        or(
          ...requests.map((request) =>
            and(
              eq(appWorkoutRequests.clientId, request.clientId),
              eq(appWorkoutRequests.userId, request.userId),
              eq(appWorkoutRequests.key, request.key),
            ),
          ),
        ),
      );
  }
  if (!retention) {
    return { expired: expired.length, receipts: requests.length, stamped: 0, scrubbed: 0 };
  }
  const unstamped = await transaction
    .select({ id: appWorkouts.id })
    .from(appWorkouts)
    .where(and(STOPPED_WITHOUT_RUNNING, isNull(appWorkouts.completedAt)))
    .limit(APP_WORKOUT_MAINTENANCE_BATCH)
    .for('update', { skipLocked: true });
  if (unstamped.length) {
    await transaction
      .update(appWorkouts)
      .set({ completedAt: now })
      .where(
        inArray(
          appWorkouts.id,
          unstamped.map((workout) => workout.id),
        ),
      );
  }
  const due = await transaction
    .select({ id: appWorkouts.id, spec: appWorkouts.spec })
    .from(appWorkouts)
    .where(
      and(
        STOPPED_WITHOUT_RUNNING,
        lte(appWorkouts.completedAt, new Date(now.getTime() - FINISHED_WORKOUT_RETENTION_DAYS * DAY_MS)),
      ),
    )
    .orderBy(asc(appWorkouts.completedAt), asc(appWorkouts.id))
    .limit(APP_WORKOUT_MAINTENANCE_BATCH)
    .for('update', { skipLocked: true });
  for (const workout of due) {
    await transaction
      .update(appWorkouts)
      .set({ spec: scrubbedWorkoutSpec(workout.spec), scrubbedAt: now })
      .where(and(eq(appWorkouts.id, workout.id), STOPPED_WITHOUT_RUNNING));
  }
  return { expired: expired.length, receipts: requests.length, stamped: unstamped.length, scrubbed: due.length };
}

/** A full batch from any step means work may be waiting. */
export function appWorkoutMaintenanceMayHaveMore(batch: AppWorkoutMaintenanceBatch): boolean {
  return Object.values(batch).some((rows) => rows >= APP_WORKOUT_MAINTENANCE_BATCH);
}
