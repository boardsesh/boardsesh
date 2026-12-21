import { LEAVE_SESSION_AND_FINISH_GUEST_WORKOUT } from '@boardsesh/graphql/operations/app-workouts';
import { LEAVE_SESSION } from '@boardsesh/graphql/operations/queue-session';
import { execute, GraphQLOperationError } from '@boardsesh/graphql-client';
import { getWsClient } from '../../lib/graphql/ws-client';
import { hasPartnerWorkout } from '../../lib/pending-workout-store';
import { reportHandledError } from '../../lib/error-reporting';

export type ClearSessionOptions = {
  notifyServer?: boolean;
  /** Only a confirmed Leave from Record can finish a guest workout. */
  finishGuestWorkoutIn?: string;
  isOperationCurrent?: () => boolean;
};

/** Session switches and failed Ends release presence even when the socket is offline. */
async function releasePresence(): Promise<void> {
  try {
    await execute(getWsClient, { query: LEAVE_SESSION }, 5000);
  } catch (error) {
    if (__DEV__) {
      console.warn('[queue] leaveSession on switch failed', error);
    }
  }
}

export async function notifySessionLeave(sessionId: string, finishGuestWorkout: boolean, isCurrent: () => boolean) {
  if (!finishGuestWorkout) {
    return releasePresence();
  }
  // The workout may have started on another device or still be hydrating.
  // Ask the server even without a local association.
  const knownWorkout = hasPartnerWorkout(sessionId);
  let result: { leaveSession: boolean };
  try {
    result = await execute<{ leaveSession: boolean }>(
      getWsClient,
      { query: LEAVE_SESSION_AND_FINISH_GUEST_WORKOUT, variables: { sessionId } },
      { timeoutMs: 5000, resolveOnNext: true, rateLimitRetries: 0 },
    );
  } catch (error) {
    // Only a pre-execution schema rejection permits an unscoped legacy leave.
    if (
      error instanceof Error &&
      /Unknown argument "finishGuestWorkoutIn" on field "Mutation\.leaveSession"/.test(error.message)
    ) {
      reportHandledError(error, { tags: { source: 'partner-workout', op: 'legacy-leave' } });
      if (isCurrent()) {
        await releasePresence();
      }
      return;
    }
    // Keep the sheet open to retry after any server refusal or a lost response
    // with an active workout. Ordinary offline leaves retain disconnect grace.
    if (knownWorkout || hasPartnerWorkout(sessionId) || error instanceof GraphQLOperationError) {
      throw error;
    }
    reportHandledError(error, { tags: { source: 'leaveSession', op: 'release-presence' } });
    return;
  }
  // A fresh socket can report false before its rejoin. Keep the existing
  // offline exit for an ordinary crew member without an active workout.
  if (!result.leaveSession && (knownWorkout || hasPartnerWorkout(sessionId))) {
    throw new Error('The session changed before the guest workout could finish.');
  }
}
