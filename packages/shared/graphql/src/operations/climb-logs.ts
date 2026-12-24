import { gql } from 'graphql-request';
import type { ClimbLogItem, ClimbLogsInput } from '@boardsesh/shared-schema';

/** Everyone's logs on one climb, a page at a time. */
export const GET_CLIMB_LOGS = gql`
  query GetClimbLogs($input: ClimbLogsInput!) {
    climbLogs(input: $input) {
      items {
        uuid
        userId
        userDisplayName
        userAvatarUrl
        climbUuid
        angle
        isMirror
        status
        attemptCount
        quality
        effectiveQuality
        difficulty
        comment
        climbedAt
      }
      cursor
      hasMore
    }
  }
`;

export type GetClimbLogsQueryVariables = {
  input: ClimbLogsInput;
};

/** ClimbLogItem narrowed to exactly the fields GET_CLIMB_LOGS selects. */
export type ClimbLogsQueryItem = Omit<
  ClimbLogItem,
  'boardType' | 'upvotes' | 'userVote' | 'commentCount' | 'sharedSends'
>;

export type GetClimbLogsQueryResponse = {
  climbLogs: {
    items: ClimbLogsQueryItem[];
    cursor?: string | null;
    hasMore: boolean;
  };
};
