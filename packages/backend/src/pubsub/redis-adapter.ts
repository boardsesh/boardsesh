import type {
  QueueEvent,
  SessionEvent,
  NotificationEvent,
  AppBugReportChangedEvent,
  CommentEvent,
  NewClimbCreatedEvent,
  BoardPresenceEvent,
  BoardQueuePreview,
  ClimbStatsEvent,
} from '@boardsesh/shared-schema';
import type Redis from 'ioredis';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { logger } from '../utils/logger';
import { BoardPresenceEventRedisSchema } from '../validation/schemas/board-presence';

// Channel naming convention
const QUEUE_CHANNEL_PREFIX = 'boardsesh:queue:';
const SESSION_CHANNEL_PREFIX = 'boardsesh:session:';
const NOTIFICATION_CHANNEL_PREFIX = 'boardsesh:notifications:';
const APP_BUG_REPORT_CHANNEL_PREFIX = 'boardsesh:app-bug-reports:';
const COMMENT_CHANNEL_PREFIX = 'boardsesh:comments:';
const NEW_CLIMB_CHANNEL_PREFIX = 'boardsesh:new-climbs:';
const BOARD_PRESENCE_CHANNEL_PREFIX = 'boardsesh:board:';
// No overlap with BOARD_PRESENCE_CHANNEL_PREFIX: the presence prefix ends in
// `board:` (colon), this one continues `board-queue:` — a hyphen, so neither
// is a prefix of the other.
const BOARD_QUEUE_CHANNEL_PREFIX = 'boardsesh:board-queue:';
const CLIMB_STATS_CHANNEL_PREFIX = 'boardsesh:climb-stats-layout:';
const EVENT_CHANNEL_PREFIXES = [
  QUEUE_CHANNEL_PREFIX,
  SESSION_CHANNEL_PREFIX,
  NOTIFICATION_CHANNEL_PREFIX,
  APP_BUG_REPORT_CHANNEL_PREFIX,
  COMMENT_CHANNEL_PREFIX,
  NEW_CLIMB_CHANNEL_PREFIX,
  BOARD_PRESENCE_CHANNEL_PREFIX,
  BOARD_QUEUE_CHANNEL_PREFIX,
  CLIMB_STATS_CHANNEL_PREFIX,
];

type RedisMessage = {
  instanceId: string;
  event:
    | QueueEvent
    | SessionEvent
    | NotificationEvent
    | AppBugReportChangedEvent
    | CommentEvent
    | NewClimbCreatedEvent
    | BoardPresenceEvent
    | BoardQueuePreview
    | ClimbStatsEvent;
  timestamp: number;
};

type IncomingRedisMessage = Pick<RedisMessage, 'event'> & { instanceId?: unknown };

type RejectedMessageCounts = { invalidJson: number; invalidEnvelope: number };

function isIncomingRedisMessage(payload: unknown): payload is IncomingRedisMessage {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return false;
  }
  const event = (payload as Record<string, unknown>).event;
  // Event fields vary by channel; validate only the shared envelope here.
  return typeof event === 'object' && event !== null && !Array.isArray(event);
}

function isHighFrequencySessionEvent(event: unknown): boolean {
  if (typeof event !== 'object' || event === null) {
    return false;
  }
  const eventType = (event as { __typename?: unknown }).__typename;
  return (
    eventType === 'WallConfirmedClimb' ||
    eventType === 'WallDisconnected' ||
    eventType === 'SessionBoardSerialChanged' ||
    eventType === 'SessionRestCadenceChanged'
  );
}

const RedisMessageEnvelopeSchema = z.object({
  instanceId: z.string().min(1).max(100),
  event: z.unknown(),
  timestamp: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
});

export type RedisPubSubAdapter = {
  publishQueueEvent(sessionId: string, event: QueueEvent): Promise<void>;
  publishSessionEvent(sessionId: string, event: SessionEvent): Promise<void>;
  publishNotificationEvent(userId: string, event: NotificationEvent): Promise<void>;
  publishAppBugReportChanged(userId: string, event: AppBugReportChangedEvent): Promise<void>;
  publishCommentEvent(entityKey: string, event: CommentEvent): Promise<void>;
  publishNewClimbEvent(channelKey: string, event: NewClimbCreatedEvent): Promise<void>;
  publishBoardPresenceEvent(boardId: string, event: BoardPresenceEvent): Promise<void>;
  publishBoardQueuePreview(boardId: string, preview: BoardQueuePreview): Promise<void>;
  publishClimbStatsEvent(channelKey: string, event: ClimbStatsEvent): Promise<void>;
  subscribeQueueChannel(sessionId: string): Promise<void>;
  subscribeSessionChannel(sessionId: string): Promise<void>;
  subscribeNotificationChannel(userId: string): Promise<void>;
  subscribeAppBugReportChannel(userId: string): Promise<void>;
  subscribeCommentChannel(entityKey: string): Promise<void>;
  subscribeNewClimbChannel(channelKey: string): Promise<void>;
  subscribeBoardPresenceChannel(boardId: string): Promise<void>;
  subscribeBoardQueueChannel(boardId: string): Promise<void>;
  subscribeClimbStatsChannel(channelKey: string): Promise<void>;
  unsubscribeQueueChannel(sessionId: string): Promise<void>;
  unsubscribeSessionChannel(sessionId: string): Promise<void>;
  unsubscribeNotificationChannel(userId: string): Promise<void>;
  unsubscribeAppBugReportChannel(userId: string): Promise<void>;
  unsubscribeCommentChannel(entityKey: string): Promise<void>;
  unsubscribeNewClimbChannel(channelKey: string): Promise<void>;
  unsubscribeBoardPresenceChannel(boardId: string): Promise<void>;
  unsubscribeBoardQueueChannel(boardId: string): Promise<void>;
  unsubscribeClimbStatsChannel(channelKey: string): Promise<void>;
  onQueueMessage(callback: (sessionId: string, event: QueueEvent) => void): void;
  onSessionMessage(callback: (sessionId: string, event: SessionEvent) => void): void;
  onNotificationMessage(callback: (userId: string, event: NotificationEvent) => void): void;
  onAppBugReportMessage(callback: (userId: string, event: AppBugReportChangedEvent) => void): void;
  onCommentMessage(callback: (entityKey: string, event: CommentEvent) => void): void;
  onNewClimbMessage(callback: (channelKey: string, event: NewClimbCreatedEvent) => void): void;
  onBoardPresenceMessage(callback: (boardId: string, event: BoardPresenceEvent) => void): void;
  onBoardQueueMessage(callback: (boardId: string, preview: BoardQueuePreview) => void): void;
  onClimbStatsMessage(callback: (channelKey: string, event: ClimbStatsEvent) => void): void;
  getInstanceId(): string;
  getRejectedMessageCounts(): RejectedMessageCounts;
};

export function createRedisPubSubAdapter(publisher: Redis, subscriber: Redis): RedisPubSubAdapter {
  const instanceId = uuidv4();
  const subscribedQueueChannels = new Set<string>();
  const subscribedSessionChannels = new Set<string>();
  const subscribedNotificationChannels = new Set<string>();
  const subscribedAppBugReportChannels = new Set<string>();
  const subscribedCommentChannels = new Set<string>();
  const subscribedNewClimbChannels = new Set<string>();
  const subscribedBoardPresenceChannels = new Set<string>();
  const subscribedBoardQueueChannels = new Set<string>();
  const subscribedClimbStatsChannels = new Set<string>();

  let queueMessageCallback: ((sessionId: string, event: QueueEvent) => void) | null = null;
  let sessionMessageCallback: ((sessionId: string, event: SessionEvent) => void) | null = null;
  let notificationMessageCallback: ((userId: string, event: NotificationEvent) => void) | null = null;
  let appBugReportMessageCallback: ((userId: string, event: AppBugReportChangedEvent) => void) | null = null;
  let commentMessageCallback: ((entityKey: string, event: CommentEvent) => void) | null = null;
  let newClimbMessageCallback: ((channelKey: string, event: NewClimbCreatedEvent) => void) | null = null;
  let boardPresenceMessageCallback: ((boardId: string, event: BoardPresenceEvent) => void) | null = null;
  let boardQueueMessageCallback: ((boardId: string, preview: BoardQueuePreview) => void) | null = null;
  let climbStatsMessageCallback: ((channelKey: string, event: ClimbStatsEvent) => void) | null = null;
  const rejectedMessageCounts: RejectedMessageCounts = { invalidJson: 0, invalidEnvelope: 0 };

  // Set up message handler
  subscriber.on('message', (channel: string, message: string) => {
    // This Redis connection is also used by other services, including Kilter
    // live sync's `*` and numeric control messages.
    if (!EVENT_CHANNEL_PREFIXES.some((prefix) => channel.startsWith(prefix))) {
      return;
    }

    let parsed: IncomingRedisMessage;
    try {
      const payload: unknown = JSON.parse(message);
      if (!isIncomingRedisMessage(payload)) {
        rejectedMessageCounts.invalidEnvelope++;
        if (rejectedMessageCounts.invalidEnvelope === 1) {
          logger.warn(`[Redis] Ignoring invalid pub/sub envelope on channel: ${channel}`);
        }
        return;
      }
      if (channel.startsWith(BOARD_PRESENCE_CHANNEL_PREFIX)) {
        RedisMessageEnvelopeSchema.parse(payload);
      }
      parsed = payload;
    } catch {
      rejectedMessageCounts.invalidJson++;
      if (rejectedMessageCounts.invalidJson === 1) {
        logger.warn(`[Redis] Ignoring invalid pub/sub JSON on channel: ${channel}`);
      }
      return;
    }

    try {
      // Skip messages from this instance (already delivered locally)
      if (parsed.instanceId === instanceId) {
        return;
      }

      if (channel.startsWith(QUEUE_CHANNEL_PREFIX)) {
        const sessionId = channel.slice(QUEUE_CHANNEL_PREFIX.length);
        if (queueMessageCallback) {
          queueMessageCallback(sessionId, parsed.event as QueueEvent);
        }
      } else if (channel.startsWith(SESSION_CHANNEL_PREFIX)) {
        const sessionId = channel.slice(SESSION_CHANNEL_PREFIX.length);
        if (sessionMessageCallback) {
          sessionMessageCallback(sessionId, parsed.event as SessionEvent);
        }
      } else if (channel.startsWith(NOTIFICATION_CHANNEL_PREFIX)) {
        const userId = channel.slice(NOTIFICATION_CHANNEL_PREFIX.length);
        if (notificationMessageCallback) {
          notificationMessageCallback(userId, parsed.event as NotificationEvent);
        }
      } else if (channel.startsWith(APP_BUG_REPORT_CHANNEL_PREFIX)) {
        const event = parsed.event as Partial<AppBugReportChangedEvent>;
        if (
          typeof event.reportId !== 'string' ||
          !/^[1-9]\d{0,18}$/.test(event.reportId) ||
          BigInt(event.reportId) > 9223372036854775807n
        ) {
          return;
        }
        appBugReportMessageCallback?.(channel.slice(APP_BUG_REPORT_CHANNEL_PREFIX.length), {
          reportId: event.reportId,
        });
      } else if (channel.startsWith(COMMENT_CHANNEL_PREFIX)) {
        const entityKey = channel.slice(COMMENT_CHANNEL_PREFIX.length);
        if (commentMessageCallback) {
          commentMessageCallback(entityKey, parsed.event as CommentEvent);
        }
      } else if (channel.startsWith(BOARD_QUEUE_CHANNEL_PREFIX)) {
        // No ordering requirement relative to any other branch:
        // `boardsesh:board-queue:` and `boardsesh:board:` are disjoint (the
        // hyphen after `board` breaks the startsWith match, see the prefix
        // constants). This branch sits here purely to keep the two
        // board-keyed domains adjacent.
        const boardId = channel.slice(BOARD_QUEUE_CHANNEL_PREFIX.length);
        if (boardQueueMessageCallback) {
          boardQueueMessageCallback(boardId, parsed.event as BoardQueuePreview);
        }
      } else if (channel.startsWith(BOARD_PRESENCE_CHANNEL_PREFIX)) {
        // Checked before NEW_CLIMB so the more specific `boardsesh:board:`
        // prefix wins (NEW_CLIMB is `boardsesh:new-climbs:` so they don't
        // actually overlap, but ordering keeps intent obvious).
        const boardId = channel.slice(BOARD_PRESENCE_CHANNEL_PREFIX.length);
        const event = BoardPresenceEventRedisSchema.parse(parsed.event);
        if (event.__typename === 'BoardLayersChanged' && String(event.snapshot.boardId) !== boardId) {
          throw new Error(
            `BoardLayersChanged snapshot board ${event.snapshot.boardId} does not match Redis channel board ${boardId}`,
          );
        }
        if (boardPresenceMessageCallback) {
          boardPresenceMessageCallback(boardId, event);
        }
      } else if (channel.startsWith(NEW_CLIMB_CHANNEL_PREFIX)) {
        const channelKey = channel.slice(NEW_CLIMB_CHANNEL_PREFIX.length);
        if (newClimbMessageCallback) {
          newClimbMessageCallback(channelKey, parsed.event as NewClimbCreatedEvent);
        }
      } else if (channel.startsWith(CLIMB_STATS_CHANNEL_PREFIX)) {
        const channelKey = channel.slice(CLIMB_STATS_CHANNEL_PREFIX.length);
        if (climbStatsMessageCallback) {
          climbStatsMessageCallback(channelKey, parsed.event as ClimbStatsEvent);
        }
      }

      // Logging must not prevent a valid message from reaching its subscribers.
      const senderId =
        typeof parsed.instanceId === 'string' && parsed.instanceId ? parsed.instanceId.slice(0, 8) : 'unknown';
      const logMessage = `[Redis] Received cross-instance message from ${senderId} on channel: ${channel}`;
      if (channel.startsWith(SESSION_CHANNEL_PREFIX) && isHighFrequencySessionEvent(parsed.event)) {
        logger.debug(logMessage);
      } else {
        logger.info(logMessage);
      }
    } catch (error) {
      logger.error('[Redis] Failed to dispatch message:', error);
    }
  });

  return {
    async publishQueueEvent(sessionId: string, event: QueueEvent): Promise<void> {
      const channel = `${QUEUE_CHANNEL_PREFIX}${sessionId}`;
      const message: RedisMessage = {
        instanceId,
        event,
        timestamp: Date.now(),
      };
      logger.info(`[Redis] Publishing queue event to channel: ${sessionId} (type: ${event.__typename})`);
      await publisher.publish(channel, JSON.stringify(message));
    },

    async publishSessionEvent(sessionId: string, event: SessionEvent): Promise<void> {
      const channel = `${SESSION_CHANNEL_PREFIX}${sessionId}`;
      const message: RedisMessage = {
        instanceId,
        event,
        timestamp: Date.now(),
      };
      // Drop high-frequency wall events to debug to keep INFO useful.
      // `WallConfirmedClimb` fires on every BLE confirm, `WallDisconnected` on
      // every wall drop, `SessionBoardSerialChanged` on every reconnect and
      // `SessionRestCadenceChanged` on every crew tick and rest — all noisy.
      // Membership-level events stay at INFO since they're rare and useful for
      // triage.
      const logMessage = `[Redis] Publishing session event to channel: ${sessionId} (type: ${event.__typename})`;
      if (isHighFrequencySessionEvent(event)) {
        logger.debug(logMessage);
      } else {
        logger.info(logMessage);
      }
      await publisher.publish(channel, JSON.stringify(message));
    },

    async publishNotificationEvent(userId: string, event: NotificationEvent): Promise<void> {
      const channel = `${NOTIFICATION_CHANNEL_PREFIX}${userId}`;
      const message: RedisMessage = {
        instanceId,
        event,
        timestamp: Date.now(),
      };
      await publisher.publish(channel, JSON.stringify(message));
    },

    async publishAppBugReportChanged(userId: string, event: AppBugReportChangedEvent): Promise<void> {
      const channel = `${APP_BUG_REPORT_CHANNEL_PREFIX}${userId}`;
      const message: RedisMessage = {
        instanceId,
        event,
        timestamp: Date.now(),
      };
      await publisher.publish(channel, JSON.stringify(message));
    },

    async publishCommentEvent(entityKey: string, event: CommentEvent): Promise<void> {
      const channel = `${COMMENT_CHANNEL_PREFIX}${entityKey}`;
      const message: RedisMessage = {
        instanceId,
        event,
        timestamp: Date.now(),
      };
      await publisher.publish(channel, JSON.stringify(message));
    },

    async publishNewClimbEvent(channelKey: string, event: NewClimbCreatedEvent): Promise<void> {
      const channel = `${NEW_CLIMB_CHANNEL_PREFIX}${channelKey}`;
      const message: RedisMessage = {
        instanceId,
        event,
        timestamp: Date.now(),
      };
      await publisher.publish(channel, JSON.stringify(message));
    },

    async publishBoardPresenceEvent(boardId: string, event: BoardPresenceEvent): Promise<void> {
      const channel = `${BOARD_PRESENCE_CHANNEL_PREFIX}${boardId}`;
      const message: RedisMessage = {
        instanceId,
        event,
        timestamp: Date.now(),
      };
      await publisher.publish(channel, JSON.stringify(message));
    },

    async publishBoardQueuePreview(boardId: string, preview: BoardQueuePreview): Promise<void> {
      const channel = `${BOARD_QUEUE_CHANNEL_PREFIX}${boardId}`;
      const message: RedisMessage = {
        instanceId,
        event: preview,
        timestamp: Date.now(),
      };
      await publisher.publish(channel, JSON.stringify(message));
    },

    async publishClimbStatsEvent(channelKey: string, event: ClimbStatsEvent): Promise<void> {
      const channel = `${CLIMB_STATS_CHANNEL_PREFIX}${channelKey}`;
      const message: RedisMessage = { instanceId, event, timestamp: Date.now() };
      await publisher.publish(channel, JSON.stringify(message));
    },

    async subscribeQueueChannel(sessionId: string): Promise<void> {
      const channel = `${QUEUE_CHANNEL_PREFIX}${sessionId}`;
      if (subscribedQueueChannels.has(channel)) {
        return;
      }
      await subscriber.subscribe(channel);
      subscribedQueueChannels.add(channel);
      logger.info(`[Redis] Subscribed to queue channel: ${sessionId}`);
    },

    async subscribeSessionChannel(sessionId: string): Promise<void> {
      const channel = `${SESSION_CHANNEL_PREFIX}${sessionId}`;
      if (subscribedSessionChannels.has(channel)) {
        return;
      }
      await subscriber.subscribe(channel);
      subscribedSessionChannels.add(channel);
      logger.info(`[Redis] Subscribed to session channel: ${sessionId}`);
    },

    async unsubscribeQueueChannel(sessionId: string): Promise<void> {
      const channel = `${QUEUE_CHANNEL_PREFIX}${sessionId}`;
      if (!subscribedQueueChannels.has(channel)) {
        return;
      }
      await subscriber.unsubscribe(channel);
      subscribedQueueChannels.delete(channel);
      logger.info(`[Redis] Unsubscribed from queue channel: ${sessionId}`);
    },

    async unsubscribeSessionChannel(sessionId: string): Promise<void> {
      const channel = `${SESSION_CHANNEL_PREFIX}${sessionId}`;
      if (!subscribedSessionChannels.has(channel)) {
        return;
      }
      await subscriber.unsubscribe(channel);
      subscribedSessionChannels.delete(channel);
      logger.info(`[Redis] Unsubscribed from session channel: ${sessionId}`);
    },

    async subscribeNotificationChannel(userId: string): Promise<void> {
      const channel = `${NOTIFICATION_CHANNEL_PREFIX}${userId}`;
      if (subscribedNotificationChannels.has(channel)) {
        return;
      }
      await subscriber.subscribe(channel);
      subscribedNotificationChannels.add(channel);
    },

    async subscribeAppBugReportChannel(userId: string): Promise<void> {
      const channel = `${APP_BUG_REPORT_CHANNEL_PREFIX}${userId}`;
      if (subscribedAppBugReportChannels.has(channel)) {
        return;
      }
      await subscriber.subscribe(channel);
      subscribedAppBugReportChannels.add(channel);
    },

    async subscribeCommentChannel(entityKey: string): Promise<void> {
      const channel = `${COMMENT_CHANNEL_PREFIX}${entityKey}`;
      if (subscribedCommentChannels.has(channel)) {
        return;
      }
      await subscriber.subscribe(channel);
      subscribedCommentChannels.add(channel);
    },

    async subscribeNewClimbChannel(channelKey: string): Promise<void> {
      const channel = `${NEW_CLIMB_CHANNEL_PREFIX}${channelKey}`;
      if (subscribedNewClimbChannels.has(channel)) {
        return;
      }
      await subscriber.subscribe(channel);
      subscribedNewClimbChannels.add(channel);
      logger.info(`[Redis] Subscribed to new climb channel: ${channelKey}`);
    },

    async subscribeBoardPresenceChannel(boardId: string): Promise<void> {
      const channel = `${BOARD_PRESENCE_CHANNEL_PREFIX}${boardId}`;
      if (subscribedBoardPresenceChannels.has(channel)) {
        return;
      }
      await subscriber.subscribe(channel);
      subscribedBoardPresenceChannels.add(channel);
      logger.info(`[Redis] Subscribed to board presence channel: ${boardId}`);
    },

    async subscribeBoardQueueChannel(boardId: string): Promise<void> {
      const channel = `${BOARD_QUEUE_CHANNEL_PREFIX}${boardId}`;
      if (subscribedBoardQueueChannels.has(channel)) {
        return;
      }
      await subscriber.subscribe(channel);
      subscribedBoardQueueChannels.add(channel);
      logger.info(`[Redis] Subscribed to board queue channel: ${boardId}`);
    },

    async subscribeClimbStatsChannel(channelKey: string): Promise<void> {
      const channel = `${CLIMB_STATS_CHANNEL_PREFIX}${channelKey}`;
      if (subscribedClimbStatsChannels.has(channel)) {
        return;
      }
      await subscriber.subscribe(channel);
      subscribedClimbStatsChannels.add(channel);
      logger.info(`[Redis] Subscribed to climb stats channel: ${channelKey}`);
    },

    async unsubscribeNotificationChannel(userId: string): Promise<void> {
      const channel = `${NOTIFICATION_CHANNEL_PREFIX}${userId}`;
      if (!subscribedNotificationChannels.has(channel)) {
        return;
      }
      await subscriber.unsubscribe(channel);
      subscribedNotificationChannels.delete(channel);
    },

    async unsubscribeAppBugReportChannel(userId: string): Promise<void> {
      const channel = `${APP_BUG_REPORT_CHANNEL_PREFIX}${userId}`;
      if (!subscribedAppBugReportChannels.has(channel)) {
        return;
      }
      await subscriber.unsubscribe(channel);
      subscribedAppBugReportChannels.delete(channel);
    },

    async unsubscribeCommentChannel(entityKey: string): Promise<void> {
      const channel = `${COMMENT_CHANNEL_PREFIX}${entityKey}`;
      if (!subscribedCommentChannels.has(channel)) {
        return;
      }
      await subscriber.unsubscribe(channel);
      subscribedCommentChannels.delete(channel);
    },

    async unsubscribeNewClimbChannel(channelKey: string): Promise<void> {
      const channel = `${NEW_CLIMB_CHANNEL_PREFIX}${channelKey}`;
      if (!subscribedNewClimbChannels.has(channel)) {
        return;
      }
      await subscriber.unsubscribe(channel);
      subscribedNewClimbChannels.delete(channel);
      logger.info(`[Redis] Unsubscribed from new climb channel: ${channelKey}`);
    },

    async unsubscribeBoardPresenceChannel(boardId: string): Promise<void> {
      const channel = `${BOARD_PRESENCE_CHANNEL_PREFIX}${boardId}`;
      if (!subscribedBoardPresenceChannels.has(channel)) {
        return;
      }
      await subscriber.unsubscribe(channel);
      subscribedBoardPresenceChannels.delete(channel);
      logger.info(`[Redis] Unsubscribed from board presence channel: ${boardId}`);
    },

    async unsubscribeBoardQueueChannel(boardId: string): Promise<void> {
      const channel = `${BOARD_QUEUE_CHANNEL_PREFIX}${boardId}`;
      if (!subscribedBoardQueueChannels.has(channel)) {
        return;
      }
      await subscriber.unsubscribe(channel);
      subscribedBoardQueueChannels.delete(channel);
      logger.info(`[Redis] Unsubscribed from board queue channel: ${boardId}`);
    },

    async unsubscribeClimbStatsChannel(channelKey: string): Promise<void> {
      const channel = `${CLIMB_STATS_CHANNEL_PREFIX}${channelKey}`;
      if (!subscribedClimbStatsChannels.has(channel)) {
        return;
      }
      await subscriber.unsubscribe(channel);
      subscribedClimbStatsChannels.delete(channel);
      logger.info(`[Redis] Unsubscribed from climb stats channel: ${channelKey}`);
    },

    onQueueMessage(callback: (sessionId: string, event: QueueEvent) => void): void {
      queueMessageCallback = callback;
    },

    onSessionMessage(callback: (sessionId: string, event: SessionEvent) => void): void {
      sessionMessageCallback = callback;
    },

    onNotificationMessage(callback: (userId: string, event: NotificationEvent) => void): void {
      notificationMessageCallback = callback;
    },

    onAppBugReportMessage(callback: (userId: string, event: AppBugReportChangedEvent) => void): void {
      appBugReportMessageCallback = callback;
    },

    onCommentMessage(callback: (entityKey: string, event: CommentEvent) => void): void {
      commentMessageCallback = callback;
    },

    onNewClimbMessage(callback: (channelKey: string, event: NewClimbCreatedEvent) => void): void {
      newClimbMessageCallback = callback;
    },

    onBoardPresenceMessage(callback: (boardId: string, event: BoardPresenceEvent) => void): void {
      boardPresenceMessageCallback = callback;
    },

    onBoardQueueMessage(callback: (boardId: string, preview: BoardQueuePreview) => void): void {
      boardQueueMessageCallback = callback;
    },

    onClimbStatsMessage(callback: (channelKey: string, event: ClimbStatsEvent) => void): void {
      climbStatsMessageCallback = callback;
    },

    getInstanceId(): string {
      return instanceId;
    },

    getRejectedMessageCounts(): RejectedMessageCounts {
      return { ...rejectedMessageCounts };
    },
  };
}
