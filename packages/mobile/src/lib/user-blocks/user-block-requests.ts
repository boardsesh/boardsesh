// Every request about blocking.

import {
  BLOCK_USER,
  GET_BLOCKED_USERS,
  UNBLOCK_USER,
  type BlockedUser,
  type BlockedUsersResponse,
  type BlockUserResponse,
  type UnblockUserResponse,
} from '@boardsesh/graphql/operations/user-blocks';
import { getHttpClient } from '../graphql/client';

export type { BlockedUser };

/** Everyone the signed-in climber blocks, latest first, all of them at once. */
export async function blockedUsers(): Promise<readonly BlockedUser[]> {
  const answer = await getHttpClient().request<BlockedUsersResponse>(GET_BLOCKED_USERS);
  return answer.blockedUsers;
}

/** True again for somebody who is blocked already. */
export async function blockUser(userId: string): Promise<boolean> {
  const answer = await getHttpClient().request<BlockUserResponse>(BLOCK_USER, { userId });
  return answer.blockUser;
}

/** Lifts only their own block, and brings nothing back that it took away. */
export async function unblockUser(userId: string): Promise<boolean> {
  const answer = await getHttpClient().request<UnblockUserResponse>(UNBLOCK_USER, { userId });
  return answer.unblockUser;
}
