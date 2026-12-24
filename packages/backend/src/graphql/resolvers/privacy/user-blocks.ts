import { GraphQLError } from 'graphql';
import { z } from 'zod';
import type { BlockedUser, ConnectionContext } from '@boardsesh/shared-schema';
import { blockUser, listBlockedUsers, unblockUser } from '../../../services/user-blocks';
import { applyRateLimit, requireAuthenticated, validateInput } from '../shared/helpers';
import { notFound } from './errors';

/**
 * Blocking another climber (docs/product/blocking.md). Open whatever
 * `BOARDSESH_PRIVACY_ENABLED` says: it is a safety control, not a privacy
 * setting, and it has to work wherever climbers can reach each other.
 */

const userIdSchema = z.string().trim().min(1).max(255);

async function blockActor(ctx: ConnectionContext): Promise<string> {
  requireAuthenticated(ctx);
  // One budget for both, so blocking and unblocking in a loop cannot double it.
  await applyRateLimit(ctx, 30, 'userBlockMutation');
  return ctx.userId!;
}

export const userBlockQueries = {
  blockedUsers: async (_: unknown, __: unknown, ctx: ConnectionContext): Promise<BlockedUser[]> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 60, 'blockedUsers');
    return listBlockedUsers(ctx.userId!);
  },
};

export const userBlockMutations = {
  blockUser: async (_: unknown, args: { userId: string }, ctx: ConnectionContext): Promise<boolean> => {
    const blockerId = await blockActor(ctx);
    const userId = validateInput(userIdSchema, args.userId, 'userId');
    if (userId === blockerId) {
      throw new GraphQLError('Cannot block yourself', { extensions: { code: 'BAD_USER_INPUT' } });
    }
    if (!(await blockUser(blockerId, userId))) {
      notFound();
    }
    return true;
  },
  unblockUser: async (_: unknown, args: { userId: string }, ctx: ConnectionContext): Promise<boolean> => {
    const blockerId = await blockActor(ctx);
    await unblockUser(blockerId, validateInput(userIdSchema, args.userId, 'userId'));
    return true;
  },
};

/**
 * `publicProfile` answers this itself. Follower, following and search rows leave
 * out everyone in a block with the viewer, so a row that is there is not blocked.
 */
export const userBlockProfileFields = {
  isBlockedByMe: (profile: { isBlockedByMe?: boolean }): boolean => profile.isBlockedByMe ?? false,
};
