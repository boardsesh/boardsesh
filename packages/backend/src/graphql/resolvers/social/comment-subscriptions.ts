import type { ConnectionContext, CommentEvent } from '@boardsesh/shared-schema';
import { pubsub } from '../../../pubsub/index';
import { clipForMessage } from '../../../utils/clip-for-message';
import { createEagerAsyncIterator } from '../shared/async-iterators';
import { withSubscriptionCleanup } from '../shared/managed-subscription';
import { SocialEntityTypeSchema } from '../../../validation/schemas';
import { isThreadOpen } from './comment-target';
import { canReadDeletedComment, canReadSocialEntity } from '../shared/activity-privacy';

// Derive the allow-list from the shared Zod enum so it can never drift from
// SocialEntityType. A hand-rolled list here previously dropped 'session' and
// 'gym', breaking realtime comments on those pages (issue #2357).
const VALID_ENTITY_TYPES = new Set<string>(SocialEntityTypeSchema.options);

// Composite entity IDs (e.g. "playlist_uuid:climb_uuid") can be long but
// should never exceed a reasonable bound. UUIDs are 36 chars, so a composite
// of two with separator is ~73. 256 provides generous headroom.
const MAX_ENTITY_ID_LENGTH = 256;

export const socialCommentSubscriptions = {
  commentUpdates: {
    subscribe: withSubscriptionCleanup(async function* (
      lifetime,
      _: unknown,
      { entityType, entityId }: { entityType: string; entityId: string },
      ctx: ConnectionContext,
    ) {
      // Validate inputs to prevent channel injection
      if (!VALID_ENTITY_TYPES.has(entityType)) {
        throw new Error(`Invalid entity type: ${clipForMessage(entityType)}`);
      }
      if (!entityId || entityId.length > MAX_ENTITY_ID_LENGTH) {
        throw new Error('Invalid entity ID');
      }

      const entityKey = `${entityType}:${entityId}`;
      const viewerId = ctx.isAuthenticated ? ctx.userId : null;
      const canRead = async () =>
        (await canReadSocialEntity(entityType, entityId, viewerId)) &&
        (await isThreadOpen(ctx, { entityType, entityId }));
      if (!(await canRead())) {
        return;
      }

      const asyncIterator = await lifetime.own(
        createEagerAsyncIterator<CommentEvent>((push) => {
          return pubsub.subscribeComments(entityKey, push);
        }, `commentUpdates:${entityKey}`),
      );

      for await (const event of asyncIterator) {
        if (!(await canRead())) {
          return;
        }
        if ('comment' in event && !(await canReadSocialEntity('comment', event.comment.uuid, viewerId))) {
          continue;
        }
        if (
          event.__typename === 'CommentDeleted' &&
          (!event.authorUserId ||
            event.parentCommentId === undefined ||
            !(await canReadDeletedComment(
              {
                commentUuid: event.commentUuid,
                authorUserId: event.authorUserId,
                parentCommentId: event.parentCommentId,
                entityType,
                entityId,
              },
              viewerId,
            )))
        ) {
          continue;
        }
        yield { commentUpdates: event };
      }
    }),
  },
};
