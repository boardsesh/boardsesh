import { redactQueueEvent, redactQueueState } from '../../../services/privacy-queue-events';
import { canAccessResource } from '../../../services/privacy';
import type { ConnectionContext, QueueEvent } from '@boardsesh/shared-schema';
import { roomManager } from '../../../services/room-manager';
import { pubsub } from '../../../pubsub/index';
import { movesSessionWall } from '../../../services/session-wall-refresh';
import { requireSessionMember } from '../shared/helpers';
import { createEagerAsyncIterator } from '../shared/async-iterators';
import { withSubscriptionCleanup } from '../shared/managed-subscription';

export const queueSubscriptions = {
  /**
   * Subscribe to real-time queue updates
   * Sends initial FullSync event followed by incremental updates
   * Uses eager subscription to prevent race conditions
   */
  queueUpdates: {
    subscribe: withSubscriptionCleanup(async function* (
      lifetime,
      _: unknown,
      { sessionId }: { sessionId: string },
      ctx: ConnectionContext,
    ) {
      // Verify user is a member of the session they're subscribing to
      // Uses retry logic to handle race conditions with joinSession
      await requireSessionMember(ctx, sessionId);

      // IMPORTANT: Subscribe to pubsub FIRST, before fetching state.
      // This prevents a race condition where events could be published
      // between fetching the queue state and starting to listen.
      // Events that arrive before we yield FullSync will be queued.
      // NOTE: We await here to ensure Redis subscription is established
      // before proceeding - this is critical for multi-instance sync.
      const asyncIterator = await lifetime.own(
        // `null` asks for a fresh FullSync.
        createEagerAsyncIterator<QueueEvent | null>(async (push) => {
          const unsubscribeSession = await pubsub.subscribeSession(sessionId, (event) => {
            // Attribution depends on the current wall even when both walls are
            // public, so a wall move re-sends the redacted queue as a FullSync.
            // An angle change keeps the wall and needs no FullSync.
            if (movesSessionWall(event)) {
              push(null);
            }
          });
          try {
            const unsubscribeQueue = await pubsub.subscribeQueue(sessionId, push);
            return () => {
              unsubscribeQueue();
              unsubscribeSession();
            };
          } catch (error) {
            unsubscribeSession();
            throw error;
          }
        }, `queueUpdates:${sessionId}`),
      );

      // Now fetch the current state (any events during this time are queued)
      const queueState = await roomManager.getQueueState(sessionId);
      const fullSyncSequence = queueState.sequence;

      if (!(await canAccessResource('session', sessionId, ctx.userId))) {
        return;
      }
      // Send initial FullSync
      yield {
        queueUpdates: {
          __typename: 'FullSync',
          sequence: fullSyncSequence,
          state: await redactQueueState(queueState, ctx.userId, sessionId),
        } as QueueEvent,
      };

      // Continue with queued and new events
      // Filter out events with sequence <= fullSyncSequence to prevent:
      // 1. Duplicate events (already included in FullSync state)
      // 2. Sequence gap detection on client (e.g., FullSync seq=7, then event seq=3)
      // Events queued between subscribing and fetching state will have lower sequences.
      //
      // PlaybackStateChanged is exempt: it doesn't mutate queue state, isn't
      // buffered for replay, and reuses the room's current sequence number
      // for ordering — which equals `fullSyncSequence` until the next queue
      // mutation. Always forward it so peers receive playback updates issued
      // immediately after subscribing.
      for await (const event of asyncIterator) {
        if (!(await canAccessResource('session', sessionId, ctx.userId))) {
          return;
        }
        if (event === null) {
          const freshState = await roomManager.getQueueState(sessionId);
          yield {
            queueUpdates: {
              __typename: 'FullSync' as const,
              sequence: freshState.sequence,
              state: await redactQueueState(freshState, ctx.userId, sessionId),
            },
          };
          continue;
        }
        if (event.__typename === 'PlaybackStateChanged' || event.sequence > fullSyncSequence) {
          yield { queueUpdates: await redactQueueEvent(event, ctx.userId, sessionId) };
        }
      }
    }),
  },
};
