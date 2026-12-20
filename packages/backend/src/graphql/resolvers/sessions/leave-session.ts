import type { ConnectionContext } from '@boardsesh/shared-schema';
import { runInPartnerTransaction } from '../../../auth/partner/transaction';
import type { PartnerDatabase } from '../../../auth/partner/tables';
import { db } from '../../../db/client';
import { pubsub } from '../../../pubsub/index';
import {
  completeSessionAppWorkouts,
  canConfirmWorkoutLeave,
  lockSessionAppWorkouts,
} from '../../../services/public-api/workout-lifecycle';
import { reportCompletedAppWorkouts } from '../../../services/public-api/workout-telemetry';
import { roomManager } from '../../../services/room-manager';
import type { SessionLeaveResult } from '../../../services/room-manager/types';
import { updateContext } from '../../context';
import { SessionIdSchema } from '../../../validation/schemas';
import { applyRateLimit, validateInput } from '../shared/helpers';

export function publishSessionDeparture(result: SessionLeaveResult, fallbackParticipantId: string) {
  // A participant's other connections still represent them to the crew.
  if (result.participantFullyLeft) {
    pubsub.publishSessionEvent(result.sessionId, {
      __typename: 'UserLeft',
      userId: result.participantId || fallbackParticipantId,
    });
  }
  if (result.newLeaderId) {
    pubsub.publishSessionEvent(result.sessionId, {
      __typename: 'LeaderChanged',
      leaderId: result.newLeaderParticipantId || result.newLeaderId,
      leaderConnectionId: result.newLeaderId,
    });
  }
}

export async function leaveSession(
  _: unknown,
  args: { finishGuestWorkoutIn?: string | null } | undefined,
  ctx: ConnectionContext,
): Promise<boolean> {
  const { sessionId, connectionId, userId } = ctx;
  const requestedSession = args?.finishGuestWorkoutIn;
  if (!sessionId) {
    if (
      requestedSession == null ||
      !ctx.isAuthenticated ||
      !userId ||
      ctx.transport !== 'ws' ||
      roomManager.getClient(connectionId)?.sessionId !== null
    ) {
      return false;
    }
    validateInput(SessionIdSchema, requestedSession, 'finishGuestWorkoutIn');
    await applyRateLimit(ctx, 30, 'confirmGuestWorkoutLeave');
    return canConfirmWorkoutLeave(db as unknown as PartnerDatabase, requestedSession, userId);
  }

  if (requestedSession != null) {
    const inSameRoom = () => roomManager.getClient(connectionId)?.sessionId === sessionId;
    if (requestedSession !== sessionId || !ctx.isAuthenticated || !userId || !inSameRoom()) {
      return false;
    }
    // Complete before detaching. If the transaction fails the guest can retry
    // on this connection. Other connections (e.g. Live Activity) can persist.
    const finished = await runInPartnerTransaction(db as unknown as PartnerDatabase, async (transaction) => {
      const workouts = await lockSessionAppWorkouts(transaction, sessionId, userId);
      await completeSessionAppWorkouts(transaction, workouts, 'completed', new Date());
      return workouts;
    });
    await reportCompletedAppWorkouts(finished, 'completed');
    // A new join may have taken over this socket while the transaction ran.
    if (!inSameRoom()) {
      return true;
    }
  }

  const result = await roomManager.leaveSession(connectionId);
  if (result) {
    publishSessionDeparture(result, ctx.participantId || connectionId);
    // Clear only this room. Auth owns the user UUID for later WS calls.
    if (ctx.sessionId === result.sessionId) {
      updateContext(connectionId, { sessionId: undefined, participantId: undefined });
    }
  }
  return true;
}
