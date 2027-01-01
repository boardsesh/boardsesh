import { gql } from 'graphql-request';

export const GET_USER_TICKS = gql`
  query GetUserTicks($userId: ID!, $boardType: String!) {
    userTicks(userId: $userId, boardType: $boardType) {
      climbUuid
      angle
      status
      attemptCount
      difficulty
      effectiveDifficulty
      climbedAt
      layoutId
      boardDisplayName
    }
  }
`;

export const GET_USER_TICKS_PAGE = gql`
  query GetUserTicksPage($userId: ID!, $boardType: String, $first: Int, $after: String) {
    userTicksPage(userId: $userId, boardType: $boardType, first: $first, after: $after) {
      items {
        uuid
        boardType
        climbUuid
        climbedAt
        status
        angle
        isMirror
        attemptCount
        quality
        difficulty
        comment
        boardDisplayName
      }
      nextCursor
      requiresSignIn
    }
  }
`;
