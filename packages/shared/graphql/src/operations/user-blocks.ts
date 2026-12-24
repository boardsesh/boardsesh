import { gql } from 'graphql-request';
import type { BlockedUser } from '@boardsesh/shared-schema';

export type { BlockedUser };

export const GET_BLOCKED_USERS = gql`
  query BlockedUsers {
    blockedUsers {
      id
      displayName
      avatarUrl
      blockedAt
    }
  }
`;
export const BLOCK_USER = gql`
  mutation BlockUser($userId: ID!) {
    blockUser(userId: $userId)
  }
`;
export const UNBLOCK_USER = gql`
  mutation UnblockUser($userId: ID!) {
    unblockUser(userId: $userId)
  }
`;

export type BlockedUsersResponse = { blockedUsers: BlockedUser[] };
export type BlockUserResponse = { blockUser: boolean };
export type UnblockUserResponse = { unblockUser: boolean };
