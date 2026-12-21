import { v4 as uuidv4 } from 'uuid';
import type Redis from 'ioredis';
import type { CompLiveSnapshot } from '@boardsesh/shared-schema/generated';
import { redisClientManager } from '../redis/client';
import { logger } from '../utils/logger';
import { PubSubChannel, type ChannelSubscriber } from './channel';
import { pubsub } from './index';

/**
 * The live comp streams (docs/backend/websocket-implementation.md, "Live comp
 * snapshot"): one full snapshot per change, latest wins, no replay.
 *
 * - `boardsesh:board-comp:{boardUuid}`: the public snapshot of the comp a board
 *   shows (`boardComp`). Null when the board has none to show, which clears
 *   screens after a comp is cancelled.
 * - `boardsesh:comp-staff:{compUuid}`: the staff snapshot, every name included
 *   (`compLive`). Never the same channel as the public one, so a reader of the
 *   board stream can never be handed a payload with names in it.
 *
 * Its own module rather than another domain in pubsub/index.ts: the two
 * channels and their Redis fan-in live here, on the shared subscriber
 * connection. The main adapter ignores these prefixes (it only routes its own),
 * and this listener ignores everything else. Without REDIS_URL the channels
 * dispatch in this process only, like every other domain.
 *
 * Redis is required exactly when the main pubsub says so (`pubsub.initialize`
 * connected it at startup), so these channels fail the same way as
 * `boardQueuePreview` during an outage: subscribing throws "Redis is required
 * but not connected" and the subscription errors; publishing still reaches
 * this instance's subscribers.
 */

export const BOARD_COMP_CHANNEL_PREFIX = 'boardsesh:board-comp:';
export const COMP_STAFF_CHANNEL_PREFIX = 'boardsesh:comp-staff:';

/** What a channel carries: a snapshot, or null when there is nothing to show. */
export type CompLiveMessage = CompLiveSnapshot | null;

type Envelope = { instanceId: string; snapshot: CompLiveMessage };

const instanceId = uuidv4();
const listeningSubscribers = new WeakSet<Redis>();

function redisSubscriber(): Redis | null {
  if (!redisClientManager.isRedisConnected()) {
    if (pubsub.isRedisRequired()) {
      throw new Error('Redis is required but not connected');
    }
    return null;
  }
  return redisClientManager.getClients().subscriber;
}

function isEnvelope(value: unknown): value is Envelope {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.instanceId === 'string' &&
    (candidate.snapshot === null || (typeof candidate.snapshot === 'object' && candidate.snapshot !== undefined))
  );
}

function makeChannel(label: string, prefix: string): PubSubChannel<CompLiveMessage> {
  return new PubSubChannel<CompLiveMessage>({
    label,
    redisSubscribe: async (key) => {
      const subscriber = redisSubscriber();
      if (subscriber) {
        listenOn(subscriber);
        await subscriber.subscribe(`${prefix}${key}`);
      }
    },
    redisUnsubscribe: async (key) => {
      if (redisClientManager.isRedisConnected()) {
        await redisClientManager.getClients().subscriber.unsubscribe(`${prefix}${key}`);
      }
    },
    redisPublish: async (key, snapshot) => {
      if (redisClientManager.isRedisConnected()) {
        const envelope: Envelope = { instanceId, snapshot };
        await redisClientManager.getClients().publisher.publish(`${prefix}${key}`, JSON.stringify(envelope));
      }
    },
    isRedisRequired: () => pubsub.isRedisRequired(),
    logger,
  });
}

const boardChannel = makeChannel('board comp', BOARD_COMP_CHANNEL_PREFIX);
const staffChannel = makeChannel('comp staff', COMP_STAFF_CHANNEL_PREFIX);

/** Which of the two channels a Redis channel name belongs to, and its key. */
function routeOf(channel: string): { target: typeof boardChannel; key: string } | null {
  if (channel.startsWith(BOARD_COMP_CHANNEL_PREFIX)) {
    return { target: boardChannel, key: channel.slice(BOARD_COMP_CHANNEL_PREFIX.length) };
  }
  if (channel.startsWith(COMP_STAFF_CHANNEL_PREFIX)) {
    return { target: staffChannel, key: channel.slice(COMP_STAFF_CHANNEL_PREFIX.length) };
  }
  return null;
}

function listenOn(subscriber: Redis): void {
  if (listeningSubscribers.has(subscriber)) {
    return;
  }
  listeningSubscribers.add(subscriber);
  subscriber.on('message', (channel: string, message: string) => {
    const route = routeOf(channel);
    if (!route) {
      return;
    }
    try {
      const parsed: unknown = JSON.parse(message);
      // Messages this instance sent were already delivered locally.
      if (isEnvelope(parsed) && parsed.instanceId !== instanceId) {
        route.target.dispatchLocal(route.key, parsed.snapshot);
      }
    } catch {
      logger.warn(`[CompLive] Ignoring invalid pub/sub JSON on channel: ${channel}`);
    }
  });
}

export function subscribeBoardComp(
  boardUuid: string,
  callback: ChannelSubscriber<CompLiveMessage>,
): Promise<() => void> {
  return boardChannel.subscribe(boardUuid, callback);
}

export function publishBoardComp(boardUuid: string, snapshot: CompLiveMessage): void {
  boardChannel.publish(boardUuid, snapshot);
}

export function subscribeCompStaff(
  compUuid: string,
  callback: ChannelSubscriber<CompLiveMessage>,
): Promise<() => void> {
  return staffChannel.subscribe(compUuid, callback);
}

export function publishCompStaff(compUuid: string, snapshot: CompLiveMessage): void {
  staffChannel.publish(compUuid, snapshot);
}

export function getCompLiveChannelStats() {
  return { board: boardChannel.getRuntimeStats(), staff: staffChannel.getRuntimeStats() };
}
