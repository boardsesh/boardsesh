import { unavailable } from '../video-post/request-unavailable';

// Every request about blocking, as the server understands them (#9075). Not connected yet. Until then each
// one answers like a server that has nobody blocked and can't block.
// Replace the bodies below and nothing else has to change.

/** `BlockedUser`. */
export type BlockedUser = { id: string; displayName: string | null; avatarUrl: string | null; blockedAt: string };

/** `query blockedUsers`. Everyone the signed-in climber blocks, latest first, all of them at once. */
export const blockedUsers = async (): Promise<readonly BlockedUser[]> => [];

/** `mutation blockUser(userId)`. True again for somebody who is blocked already. */
export const blockUser = async (_userId: string): Promise<boolean> => {
  throw unavailable('blockUser');
};

/** `mutation unblockUser(userId)`. Lifts only their own block, and brings nothing back that it took away. */
export const unblockUser = async (_userId: string): Promise<boolean> => {
  throw unavailable('unblockUser');
};
