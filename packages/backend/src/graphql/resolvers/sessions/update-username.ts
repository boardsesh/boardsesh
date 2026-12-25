import type { ConnectionContext } from '@boardsesh/shared-schema';
import { pubsub } from '../../../pubsub/index';
import { roomManager } from '../../../services/room-manager';
import { AvatarUrlSchema, UsernameSchema } from '../../../validation/schemas';
import { applyRateLimit, validateInput } from '../shared/helpers';

/**
 * As many a minute as `createSession` and `endSession`, the other calls a
 * climber makes once in a while. A bucket of its own, so switching climbs never
 * uses up a rename and a client stuck renaming never stops the queue.
 */
export const RATE_LIMIT_UPDATE_USERNAME_OP = 'updateUsername';
export const RATE_LIMIT_UPDATE_USERNAME = 180;

/**
 * Update username and avatar for the current user in the session
 * Re-announces the user to all session members
 *
 * No sign-in needed: people join a crew without an account, and the name here
 * lasts as long as their connection. Without one the limit counts by address.
 */
export async function updateUsername(
  _: unknown,
  { username, avatarUrl }: { username: string; avatarUrl?: string },
  ctx: ConnectionContext,
): Promise<boolean> {
  await applyRateLimit(ctx, RATE_LIMIT_UPDATE_USERNAME, RATE_LIMIT_UPDATE_USERNAME_OP);

  // Validate inputs
  validateInput(UsernameSchema, username, 'username');
  if (avatarUrl) {
    validateInput(AvatarUrlSchema, avatarUrl, 'avatarUrl');
  }

  await roomManager.updateUsername(ctx.connectionId, username, avatarUrl);

  if (ctx.sessionId) {
    const client = roomManager.getClient(ctx.connectionId);
    if (client) {
      // Re-announce user with updated info
      pubsub.publishSessionEvent(ctx.sessionId, {
        __typename: 'UserJoined',
        user: {
          id: client.participantId || client.connectionId,
          username,
          isLeader: client.isLeader,
          avatarUrl: client.avatarUrl,
          userId: client.userId,
          connectionState: 'CONNECTED',
        },
      });
    }
  }

  return true;
}
