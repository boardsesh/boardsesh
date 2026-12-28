import type { notifications } from '@boardsesh/db/schema';
import type { Notification } from '@boardsesh/shared-schema';
import { afterCommit, type DbTransaction } from '../db/after-commit';
import { pubsub } from '../pubsub/index';
import { logger } from '../utils/logger';

type NoticeRow = typeof notifications.$inferSelect;
type Enrich = (notices: Notification[], recipientId: string) => Promise<void>;

/**
 * Sends these notices to the open apps of whoever they are for, once `tx` is
 * committed. Only for notices without an entity type. Most name nobody, such as those
 * about a report. `enrich` adds what the feed adds to them when it loads, and the name of
 * the actor for the few that have one.
 */
export function publishNamelessNotices(tx: DbTransaction, rows: NoticeRow[], enrich?: Enrich) {
  afterCommit(tx, () => {
    void publish(rows, enrich).catch(() => {
      // They are in the feed the next time it loads.
      logger.warn('[Notices] Could not send notices live', { notices: rows.length });
    });
  });
}

async function publish(rows: NoticeRow[], enrich?: Enrich) {
  for (const { uuid, type, recipientId, actorId, entityId, createdAt } of rows) {
    const base = { uuid, type, entityId, entityType: null, actorId, isRead: false };
    const notification: Notification = { ...base, createdAt: createdAt.toISOString() };
    await enrich?.([notification], recipientId);
    pubsub.publishNotificationEvent(recipientId, { notification });
  }
}
