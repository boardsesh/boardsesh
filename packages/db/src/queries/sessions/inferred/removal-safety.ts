import { and, eq, inArray } from 'drizzle-orm';
import * as dbSchema from '../../../schema/index';
import type { ReconcileResult } from '@boardsesh/session-inference';
import type { ReconciliationTransaction } from './window-loader';

/**
 * Why a session cannot be removed without losing something a climber made or shared.
 *
 * Map from session id to the reasons, listing only sessions that have at least one.
 */
export type SessionRemovalBlockers = Map<string, string[]>;

/**
 * A reconciliation that would remove a session the caller asked to preserve.
 *
 * `blockers` is null when the caller allowed no removals at all, and otherwise names
 * what each refused session still holds.
 */
export class SessionRemovalRefusedError extends Error {
  constructor(readonly blockers: SessionRemovalBlockers | null) {
    super(
      blockers === null
        ? 'Reconciliation requires removing existing sessions; inspect this user before retrying'
        : `Reconciliation would remove sessions with history: ${describeSessionRemovalBlockers(blockers)}`,
    );
    this.name = 'SessionRemovalRefusedError';
  }
}

/** Every session a plan deletes: merge losers, then sessions an explicit session emptied. */
export function plannedSessionRemovals(result: Pick<ReconcileResult, 'merges' | 'emptiedSessionIds'>): string[] {
  return [...new Set([...result.merges.map((merge) => merge.loserId), ...result.emptiedSessionIds])];
}

/** `id (votes, name); id (comments)` — for logs and errors. */
export function describeSessionRemovalBlockers(blockers: SessionRemovalBlockers): string {
  return [...blockers].map(([sessionId, reasons]) => `${sessionId} (${reasons.join(', ')})`).join('; ');
}

const hasText = (text: string | null) => text !== null && text.trim().length > 0;

/**
 * Find the sessions among `sessionIds` whose removal would lose something.
 *
 * A session is safe to remove only when it is an inferred session nobody has touched:
 * no name, goal or notes, not `user_edited`, and no row anywhere that points at it —
 * votes, comments, notifications and feed items (untyped `entity_id`), integration
 * exports such as Strava posts (untyped `session_id`), and every table with a foreign
 * key to `board_sessions.id`: workouts, HealthKit links, participants, Live Activity
 * tokens, queues, board links and climb events.
 *
 * Its own ticks and privacy settings are not history: a merge moves the ticks to the
 * survivor and intersects the privacy, which only ever narrows who can see it. A
 * session id that no longer exists has nothing to lose.
 */
export async function findSessionRemovalBlockers(
  tx: ReconciliationTransaction,
  sessionIds: readonly string[],
): Promise<SessionRemovalBlockers> {
  const blockers: SessionRemovalBlockers = new Map();
  if (sessionIds.length === 0) {
    return blockers;
  }
  const ids = [...new Set(sessionIds)];
  const block = (sessionId: string, reason: string) => {
    blockers.set(sessionId, [...(blockers.get(sessionId) ?? []), reason]);
  };

  const sessions = await tx
    .select({
      id: dbSchema.boardSessions.id,
      origin: dbSchema.boardSessions.origin,
      name: dbSchema.boardSessions.name,
      goal: dbSchema.boardSessions.goal,
      notes: dbSchema.boardSessions.notes,
      userEdited: dbSchema.boardSessions.userEdited,
    })
    .from(dbSchema.boardSessions)
    .where(inArray(dbSchema.boardSessions.id, ids));
  for (const session of sessions) {
    if (session.origin !== 'inferred') {
      block(session.id, 'explicit');
    }
    if (hasText(session.name)) {
      block(session.id, 'name');
    }
    if (hasText(session.goal)) {
      block(session.id, 'goal');
    }
    if (hasText(session.notes)) {
      block(session.id, 'notes');
    }
    if (session.userEdited) {
      block(session.id, 'user_edited');
    }
  }

  const socialReference = (table: typeof dbSchema.votes | typeof dbSchema.comments | typeof dbSchema.feedItems) =>
    tx
      .selectDistinct({ sessionId: table.entityId })
      .from(table)
      .where(and(eq(table.entityType, 'session'), inArray(table.entityId, ids)));
  const references: Array<[string, Promise<Array<{ sessionId: string | null }>>]> = [
    ['votes', socialReference(dbSchema.votes)],
    ['comments', socialReference(dbSchema.comments)],
    ['feed_items', socialReference(dbSchema.feedItems)],
    [
      'notifications',
      tx
        .selectDistinct({ sessionId: dbSchema.notifications.entityId })
        .from(dbSchema.notifications)
        .where(and(eq(dbSchema.notifications.entityType, 'session'), inArray(dbSchema.notifications.entityId, ids))),
    ],
    [
      'resource_grants',
      tx
        .selectDistinct({ sessionId: dbSchema.resourceGrants.resourceId })
        .from(dbSchema.resourceGrants)
        .where(and(eq(dbSchema.resourceGrants.kind, 'session'), inArray(dbSchema.resourceGrants.resourceId, ids))),
    ],
  ];
  const sessionIdColumns = [
    ['integration_exports', dbSchema.integrationExports.sessionId],
    ['app_workouts', dbSchema.appWorkouts.sessionId],
    ['session_workouts', dbSchema.sessionWorkouts.sessionId],
    ['session_health_kit_workouts', dbSchema.sessionHealthKitWorkouts.sessionId],
    ['board_session_participants', dbSchema.boardSessionParticipants.sessionId],
    ['activity_push_tokens', dbSchema.activityPushTokens.sessionId],
    ['board_session_queues', dbSchema.boardSessionQueues.sessionId],
    ['session_boards', dbSchema.sessionBoards.sessionId],
    ['board_climb_events', dbSchema.boardClimbEvents.sessionId],
  ] as const;
  for (const [label, column] of sessionIdColumns) {
    references.push([label, tx.selectDistinct({ sessionId: column }).from(column.table).where(inArray(column, ids))]);
  }

  const results = await Promise.all(references.map(([, rows]) => rows));
  references.forEach(([label], index) => {
    for (const row of results[index]) {
      if (row.sessionId !== null) {
        block(row.sessionId, label);
      }
    }
  });
  return blockers;
}
