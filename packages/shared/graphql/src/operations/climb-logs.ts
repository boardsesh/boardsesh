import { gql } from 'graphql-request';
import type { ClimbLogItem, ClimbLogsInput } from '@boardsesh/shared-schema';

/** Everyone's logs on one climb, a page at a time, with their likes and replies. */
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
        upvotes
        userVote
        commentCount
        sharedSends
      }
      cursor
      hasMore
      climberCount
    }
  }
`;

/**
 * The same read as it was before likes, replies, shared sends and the climber
 * count, for a server that does not know those fields. GraphQL rejects a whole
 * document over one unknown field, so there is no asking for them "if you can".
 */
export const GET_CLIMB_LOGS_WITHOUT_SOCIAL = gql`
  query GetClimbLogsWithoutSocial($input: ClimbLogsInput!) {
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

type ClimbLogSocialField = 'upvotes' | 'userVote' | 'commentCount' | 'sharedSends';

/**
 * ClimbLogItem narrowed to the fields the two documents select. The social
 * fields are absent on an answer to GET_CLIMB_LOGS_WITHOUT_SOCIAL.
 */
export type ClimbLogsQueryItem = Omit<ClimbLogItem, 'boardType' | ClimbLogSocialField> &
  Partial<Pick<ClimbLogItem, ClimbLogSocialField>>;

export type GetClimbLogsQueryResponse = {
  climbLogs: {
    items: ClimbLogsQueryItem[];
    cursor?: string | null;
    hasMore: boolean;
    /** Everybody with a log that passes the filters, the caller too. First page only; null when it failed. */
    climberCount?: number | null;
  };
};
