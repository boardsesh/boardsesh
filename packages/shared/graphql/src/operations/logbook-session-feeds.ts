import { gql } from 'graphql-request';
import type { LogbookSession } from '@boardsesh/shared-schema';
import type {
  AscentFeedItem,
  GetUserAscentsFeedQueryResponse,
  GetUserGroupedAscentsFeedQueryResponse,
  GroupedAscentFeedItem,
} from './ticks';

/**
 * The two Logbook feeds with the session grouping (#8761): every item carries
 * the session it was logged in, and each page carries those sessions'
 * summaries. Separate documents so the Logbook with `logbook-sessions` off
 * sends exactly the documents it sent before, and the server does none of the
 * session work (it resolves `sessions` only when a query selects it).
 */

export const GET_USER_ASCENTS_FEED_WITH_SESSIONS = gql`
  query GetUserAscentsFeedWithSessions($userId: ID!, $input: AscentFeedInput) {
    userAscentsFeed(userId: $userId, input: $input) {
      items {
        uuid
        climbUuid
        climbName
        setterUsername
        boardType
        boardId
        boardDisplayName
        layoutId
        renderBoard {
          layoutId
          sizeId
          setIds
        }
        angle
        isMirror
        status
        attemptCount
        quality
        effectiveQuality
        difficulty
        difficultyName
        consensusDifficulty
        consensusDifficultyName
        boardseshDifficulty
        boardseshConfidence
        qualityAverage
        isBenchmark
        isNoMatch
        characteristics
        comment
        climbedAt
        frames
        hasBetaVideo
        sessionId
        importedFrom
      }
      sessions {
        sessionId
        origin
        isLive
        viewerCanEdit
        viewerCanShareArtwork
        name
        firstTickAt
        lastTickAt
        durationMinutes
        boardTypes
        wallLabels
        participantCount
        climbCount
        tickCount
        totalSends
        totalFlashes
        hardestGrade
        hardestDifficulty
        upvotes
        commentCount
      }
      totalCount
      hasMore
      requiresSignIn
    }
  }
`;

export const GET_USER_GROUPED_ASCENTS_FEED_WITH_SESSIONS = gql`
  query GetUserGroupedAscentsFeedWithSessions($userId: ID!, $input: AscentFeedInput) {
    userGroupedAscentsFeed(userId: $userId, input: $input) {
      nextGroupPage {
        offset
        groupItemOffset
      }
      groups {
        key
        climbUuid
        climbName
        setterUsername
        boardType
        layoutId
        renderBoard {
          layoutId
          sizeId
          setIds
        }
        angle
        isMirror
        frames
        difficultyName
        isBenchmark
        isNoMatch
        characteristics
        date
        flashCount
        sendCount
        attemptCount
        bestQuality
        latestComment
        items {
          uuid
          climbUuid
          climbName
          setterUsername
          boardType
          boardId
          boardDisplayName
          layoutId
          renderBoard {
            layoutId
            sizeId
            setIds
          }
          angle
          isMirror
          status
          attemptCount
          quality
          effectiveQuality
          difficulty
          difficultyName
          consensusDifficulty
          consensusDifficultyName
          boardseshDifficulty
          boardseshConfidence
          qualityAverage
          isBenchmark
          isNoMatch
          characteristics
          comment
          climbedAt
          frames
          hasBetaVideo
          sessionId
          importedFrom
        }
      }
      sessions {
        sessionId
        origin
        isLive
        viewerCanEdit
        viewerCanShareArtwork
        name
        firstTickAt
        lastTickAt
        durationMinutes
        boardTypes
        wallLabels
        participantCount
        climbCount
        tickCount
        totalSends
        totalFlashes
        hardestGrade
        hardestDifficulty
        upvotes
        commentCount
      }
      totalCount
      hasMore
      requiresSignIn
    }
  }
`;

/**
 * A Logbook item with its session. `sessionId` is null when the tick has no
 * session, or on another climber's logbook when the viewer may not open it.
 * Optional so the feeds without sessions produce the same shape.
 */
export type LogbookAscentFeedItem = AscentFeedItem & {
  sessionId?: string | null;
  /** The provider board the tick came from; null when it was logged in Boardsesh. Owner-only. */
  importedFrom?: string | null;
};

export type LogbookGroupedAscentFeedItem = Omit<GroupedAscentFeedItem, 'items'> & {
  items: LogbookAscentFeedItem[];
};

/** One climber's part of a session, beside a page of the Logbook feeds (`sessions[]`). */
export type LogbookSessionSummary = LogbookSession;

/** Either flat feed's response. `sessions` is there only on the document that selects it. */
export type LogbookAscentsFeedResponse = {
  userAscentsFeed: Omit<GetUserAscentsFeedQueryResponse['userAscentsFeed'], 'items'> & {
    items: LogbookAscentFeedItem[];
    sessions?: LogbookSessionSummary[];
  };
};

/** Either grouped feed's response. `sessions` is there only on the document that selects it. */
export type LogbookGroupedAscentsFeedResponse = {
  userGroupedAscentsFeed: Omit<GetUserGroupedAscentsFeedQueryResponse['userGroupedAscentsFeed'], 'groups'> & {
    groups: LogbookGroupedAscentFeedItem[];
    sessions?: LogbookSessionSummary[];
  };
};
