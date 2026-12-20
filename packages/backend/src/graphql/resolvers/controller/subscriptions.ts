import type {
  ConnectionContext,
  ControllerEvent,
  LedUpdate,
  LedCommand,
  BoardName,
  ControllerQueueItem,
  ControllerQueueSync,
  ClimbQueueItem,
  QueueEvent,
} from '@boardsesh/shared-schema';
import { buildBoardPath } from '@boardsesh/board-config';
import { logger } from '../../../utils/logger';
import { pubsub } from '../../../pubsub/index';
import { roomManager } from '../../../services/room-manager';
import { createAsyncIterator } from '../shared/async-iterators';
import { withSubscriptionCleanup } from '../shared/managed-subscription';
import { getLedPlacements } from '@boardsesh/board-constants/led-placements';
import {
  accumulateFramesToMaps,
  accumulatedMapsToFrameStrings,
  flattenFramesToUnion,
} from '@boardsesh/board-constants/hold-states';
import { applyRateLimit } from '../shared/helpers';
import { requireControllerAuthorizedForSession, touchController } from './access';
import { projectControllerItems } from './queue-content';
import { getGradeColor } from './grade-colors';
import { buildNavigationContext, findClimbIndex } from './navigation-helpers';

// LED color mapping for hold states (matches web app colors)
const HOLD_STATE_COLORS: Record<string, { r: number; g: number; b: number }> = {
  STARTING: { r: 0, g: 255, b: 0 }, // Green
  FINISH: { r: 255, g: 0, b: 255 }, // Magenta/Pink
  HAND: { r: 0, g: 255, b: 255 }, // Cyan
  FOOT: { r: 255, g: 170, b: 0 }, // Orange
  OFF: { r: 0, g: 0, b: 0 }, // Off
};

/**
 * Build a minimal ControllerQueueItem from a full ClimbQueueItem
 */
function buildControllerQueueItem(item: ClimbQueueItem): ControllerQueueItem {
  return {
    uuid: item.uuid,
    climbUuid: item.climb.uuid,
    name: item.climb.name,
    grade: item.climb.difficulty,
    gradeColor: getGradeColor(item.climb.difficulty),
  };
}

/**
 * Build a ControllerQueueSync event from current queue state
 */
function buildControllerQueueSync(queue: ClimbQueueItem[], currentIndex: number): ControllerQueueSync {
  return {
    __typename: 'ControllerQueueSync',
    queue: queue.map(buildControllerQueueItem),
    currentIndex,
  };
}

/**
 * Convert a climb's frames string to LED commands using LED placements data.
 * Derives the litUpHoldsMap from the compact frames string on-the-fly.
 *
 * Multi-frame Aurora climbs (variable-speed routes/circuits) encode their
 * lit state as comma-separated frames. The naive
 * `convertLitUpHoldsStringToMap(...)[0]` path would only ever return frame
 * zero — so the ESP32 would light the start of the route and never play
 * any subsequent frames. The controller has no animation loop, so it gets
 * the union of every frame: the whole route at once. A single-frame string
 * unions to itself, so the ESP32 behaviour for the 99% case is unchanged —
 * which is why there is no single-frame fast path here. There used to be
 * one, but once `convertLitUpHoldsStringToMap` started delegating to
 * `accumulateFramesToMaps` it called the same code by a longer name.
 */
function climbToLedCommands(
  climb: { frames: string },
  boardName: BoardName,
  ledPlacements: Record<number, number>,
): LedCommand[] {
  const framesText = climb.frames || '';
  const litUpHoldsMap = flattenFramesToUnion(accumulateFramesToMaps(framesText, boardName));
  const commands: LedCommand[] = [];

  for (const [placementIdStr, holdInfo] of Object.entries(litUpHoldsMap)) {
    const placementId = parseInt(placementIdStr, 10);
    const ledPosition = ledPlacements[placementId];

    if (ledPosition === undefined) {
      // This placement doesn't have an LED in this board configuration
      continue;
    }

    const color = HOLD_STATE_COLORS[holdInfo.state] || HOLD_STATE_COLORS.HAND;

    commands.push({
      position: ledPosition,
      r: color.r,
      g: color.g,
      b: color.b,
    });
  }

  logger.info(`[Controller] Converted ${Object.keys(litUpHoldsMap).length} holds to ${commands.length} LED commands`);
  return commands;
}

/**
 * Flatten a climb's frames for a *static* thumbnail. Same union rule as
 * `toFlatFrames` in board-constants: a hold is lit if any frame lights it,
 * last role wins. A thumbnail can't animate, so showing one frame of a
 * multi-frame climb shows a fragment.
 */
export function toThumbnailFrames(frames: string | null | undefined, boardName: BoardName): string {
  if (!frames) {
    return '';
  }
  if (!frames.includes(',') && !frames.includes('x')) {
    return frames;
  }

  const union = flattenFramesToUnion(accumulateFramesToMaps(frames, boardName));
  return accumulatedMapsToFrameStrings([union], boardName)[0] ?? '';
}

export const controllerSubscriptions = {
  /**
   * ESP32 controller subscribes to receive LED commands
   * Uses API key authentication via connectionParams
   *
   * Flow:
   * 1. Validate API key from connectionParams and verify session authorization
   * 2. Subscribe to session's current climb changes
   * 3. When climb changes, convert to LED commands and send to controller
   * 4. Send periodic pings to keep connection alive
   */
  controllerEvents: {
    subscribe: withSubscriptionCleanup(async function* (
      lifetime,
      _: unknown,
      { sessionId }: { sessionId: string },
      ctx: ConnectionContext,
    ): AsyncGenerator<{ controllerEvents: ControllerEvent }> {
      await applyRateLimit(ctx, 60, 'controllerEvents');
      const controller = await requireControllerAuthorizedForSession(ctx, sessionId);
      await touchController(ctx);

      const boardPath = buildBoardPath(controller.boardName, controller.layoutId, controller.sizeId, controller.setIds);

      logger.info(
        `[Controller] Controller ${controller.id} subscribed to session ${sessionId} (boardPath: ${boardPath})`,
      );

      // Helper to build LedUpdate with navigation context
      const buildLedUpdateWithNavigation = async (
        current: ClimbQueueItem | null | undefined,
        clientId?: string | null,
        fallbackFrames?: string | null,
      ): Promise<LedUpdate> => {
        // Get LED placements for this controller's configuration
        const ledPlacements = getLedPlacements(
          controller.boardName as BoardName,
          controller.layoutId,
          controller.sizeId,
        );

        const { queue } = await roomManager.getQueueState(sessionId);
        const projected = await projectControllerItems(controller, current ? [...queue, current] : queue);
        const climb = current ? projected.pop()?.climb : undefined;
        const currentIndex = findClimbIndex(queue, current?.uuid);
        const navigation = buildNavigationContext(projected, currentIndex);
        if (!climb?.uuid) {
          // Unmatched hardware input has no item. A hidden item must never
          // leak a fallback frame or be mistaken for a new hardware input.
          const unknownInput = !current && clientId;
          return {
            __typename: 'LedUpdate',
            commands: [],
            boardPath,
            frames: toThumbnailFrames(current ? null : fallbackFrames, controller.boardName as BoardName),
            clientId,
            // If clientId matches controller, this is an unknown BLE climb - show "Unknown Climb"
            climbName: unknownInput ? 'Unknown Climb' : undefined,
            climbGrade: unknownInput ? '?' : undefined,
            gradeColor: unknownInput ? '#888888' : undefined,
            navigation,
          };
        }

        const commands = climbToLedCommands(climb, controller.boardName as BoardName, ledPlacements);

        return {
          __typename: 'LedUpdate',
          commands,
          queueItemUuid: current?.uuid,
          climbUuid: climb.uuid,
          climbName: climb.name,
          climbGrade: climb.difficulty,
          gradeColor: getGradeColor(climb.difficulty),
          boardPath,
          frames: toThumbnailFrames(climb.frames, controller.boardName as BoardName),
          angle: climb.angle,
          navigation,
          clientId,
        };
      };

      // Queue raw events in the bounded iterator. Transform only when pulled,
      // so slow queue reads cannot accumulate an unbounded chain of promises.
      const asyncIterator = await lifetime.own(
        createAsyncIterator<QueueEvent>(
          (push) =>
            pubsub.subscribeQueue(sessionId, (event) => {
              // Playback/presence noise must not evict a pending LED change.
              if (
                event.__typename === 'QueueItemAdded' ||
                event.__typename === 'QueueItemRemoved' ||
                event.__typename === 'QueueReordered' ||
                event.__typename === 'CurrentClimbChanged' ||
                event.__typename === 'FullSync'
              ) {
                push(event);
              }
            }),
          `controllerEvents:${sessionId}`,
          {
            // Queue-only churn must not evict the latest pending LED state
            // while a preceding queue lookup is slow. Clearing is LED state too.
            isPriority: (event) => event.__typename === 'CurrentClimbChanged' || event.__typename === 'FullSync',
          },
        ),
      );

      // Send initial queue sync first (so ESP32 has queue state before LED update)
      const initialQueueState = await roomManager.getQueueState(sessionId);
      const initialQueueSync = buildControllerQueueSync(
        await projectControllerItems(controller, initialQueueState.queue),
        findClimbIndex(initialQueueState.queue, initialQueueState.currentClimbQueueItem?.uuid),
      );
      await requireControllerAuthorizedForSession(ctx, sessionId);
      yield { controllerEvents: initialQueueSync };

      // Send initial LED state
      const initialLedUpdate = await buildLedUpdateWithNavigation(initialQueueState.currentClimbQueueItem);
      await requireControllerAuthorizedForSession(ctx, sessionId);
      yield { controllerEvents: initialLedUpdate };

      // Yield events from subscription
      // Throttle lastSeenAt updates to once per minute (non-blocking)
      let lastSeenUpdate = Date.now();
      const LAST_SEEN_INTERVAL_MS = 60_000;

      for await (const queueEvent of asyncIterator) {
        let event: ControllerEvent;
        try {
          if (
            queueEvent.__typename === 'QueueItemAdded' ||
            queueEvent.__typename === 'QueueItemRemoved' ||
            queueEvent.__typename === 'QueueReordered'
          ) {
            const queueState = await roomManager.getQueueState(sessionId);
            event = buildControllerQueueSync(
              await projectControllerItems(controller, queueState.queue),
              findClimbIndex(queueState.queue, queueState.currentClimbQueueItem?.uuid),
            );
          } else if (queueEvent.__typename === 'CurrentClimbChanged' || queueEvent.__typename === 'FullSync') {
            const currentItem =
              queueEvent.__typename === 'CurrentClimbChanged'
                ? queueEvent.item
                : queueEvent.state.currentClimbQueueItem;
            event = await buildLedUpdateWithNavigation(
              currentItem,
              queueEvent.__typename === 'CurrentClimbChanged' ? queueEvent.clientId : null,
              queueEvent.__typename === 'CurrentClimbChanged' ? queueEvent.frames : null,
            );
          } else {
            continue;
          }
        } catch (error) {
          logger.error('[Controller] Error building controller event:', error);
          continue;
        }
        if (lifetime.closed) {
          return;
        }
        // Recheck after asynchronous queue reads and outside the recoverable
        // transform catch. Denial must close even a buffered stream.
        await requireControllerAuthorizedForSession(ctx, sessionId);
        // Update lastSeenAt periodically (fire-and-forget, non-blocking)
        const now = Date.now();
        if (now - lastSeenUpdate > LAST_SEEN_INTERVAL_MS) {
          lastSeenUpdate = now;
          void touchController(ctx).catch((err) => logger.error('[Controller] lastSeenAt update failed:', err));
        }

        yield { controllerEvents: event };
      }
    }),
  },
};

/**
 * Type resolver for ControllerEvent union
 */
export const controllerEventResolver = {
  __resolveType(obj: ControllerEvent) {
    if ('commands' in obj) {
      return 'LedUpdate';
    }
    if ('timestamp' in obj) {
      return 'ControllerPing';
    }
    if ('queue' in obj && 'currentIndex' in obj) {
      return 'ControllerQueueSync';
    }
    return null;
  },
};
