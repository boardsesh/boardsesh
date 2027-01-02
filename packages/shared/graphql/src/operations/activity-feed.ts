import { gql } from 'graphql-request';
import { CLIMB_VIDEO_FIELDS } from './climb-videos';
import type {
  ActivityFeedInput,
  ActivityFeedResult,
  SessionFeedResult,
  SessionDetail,
  SessionDetailTick,
} from '@boardsesh/shared-schema';

// ============================================
// Activity Feed Queries
// ============================================

export const GET_ACTIVITY_FEED = gql`
  query GetActivityFeed($input: ActivityFeedInput) {
    activityFeed(input: $input) {
      items {
        id
        type
        entityType
        entityId
        boardUuid
        actorId
        actorDisplayName
        actorAvatarUrl
        climbName
        climbUuid
        boardType
        layoutId
        gradeName
        status
        angle
        frames
        setterUsername
        commentBody
        isMirror
        isBenchmark
        isNoMatch
        difficulty
        difficultyName
        quality
        attemptCount
        comment
        commentCount
        createdAt
      }
      cursor
      hasMore
    }
  }
`;

// ============================================
// Session-Grouped Feed Queries
// ============================================

// A real fragment keeps these shared fields visible to GraphQL codegen.
const SESSION_FEED_ITEM_FIELDS = gql`
  fragment SessionFeedItemFields on SessionFeedItem {
    sessionId
    sessionType
    sessionName
    ownerUserId
    participants {
      userId
      displayName
      avatarUrl
      sends
      flashes
      attempts
    }
    totalSends
    totalFlashes
    totalAttempts
    tickCount
    gradeDistribution {
      grade
      flash
      send
      attempt
    }
    boardTypes
    hardestGrade
    firstTickAt
    lastTickAt
    durationMinutes
    goal
    notes
    upvotes
    downvotes
    voteScore
    commentCount
    hardestSend {
      uuid
      userId
      climbUuid
      climbName
      boardType
      layoutId
      renderBoard {
        layoutId
        sizeId
        setIds
      }
      angle
      status
      attemptCount
      difficulty
      difficultyName
      boardseshDifficulty
      boardseshConfidence
      quality
      isMirror
      isBenchmark
      isNoMatch
      characteristics
      comment
      frames
      setterUsername
      climbedAt
    }
    featuredBeta {
      tick {
        uuid
        userId
        climbUuid
        climbName
        boardType
        layoutId
        renderBoard {
          layoutId
          sizeId
          setIds
        }
        angle
        status
        attemptCount
        difficulty
        difficultyName
        boardseshDifficulty
        boardseshConfidence
        quality
        isMirror
        isBenchmark
        isNoMatch
        characteristics
        comment
        frames
        setterUsername
        climbedAt
      }
      betaLink {
        climbUuid
        link
        foreignUsername
        angle
        thumbnail
        isListed
        createdAt
        tickUuid
        boardId
      }
    }
    socialEntityType
    socialEntityId
  }
`;

export const GET_SESSION_GROUPED_FEED = gql`
  query GetSessionGroupedFeed($input: ActivityFeedInput) {
    sessionGroupedFeed(input: $input) {
      sessions {
        ...SessionFeedItemFields
      }
      cursor
      hasMore
    }
  }
  ${SESSION_FEED_ITEM_FIELDS}
`;

/** The climb payload behind both the single-climb card and the grouped one. */
export const CREW_CLIMB_FIELDS = gql`
  fragment CrewClimbFields on ActivityFeedItem {
    id
    type
    entityType
    entityId
    actorId
    actorDisplayName
    actorAvatarUrl
    climbUuid
    climbName
    boardType
    layoutId
    setterUsername
    frames
    description
    framesPace
    angle
    difficultyName
    ascensionistCount
    qualityAverage
    isBenchmark
    isNoMatch
    createdAt
    renderBoard {
      layoutId
      sizeId
      setIds
    }
  }
`;

/** Only this feed shows videos on its session cards, so the shared fields above leave them out. */
export const GET_CREW_FEED = gql`
  query GetCrewFeed($input: CrewFeedInput) {
    crewFeed(input: $input) {
      items {
        __typename
        ... on CrewSessionItem {
          id
          occurredAt
          session {
            ...SessionFeedItemFields
            videos {
              ...ClimbVideoFields
              largePosterUrl
            }
            videoCount
          }
        }
        ... on CrewClimbItem {
          id
          occurredAt
          climb {
            ...CrewClimbFields
          }
        }
        ... on CrewClimbGroupItem {
          id
          occurredAt
          totalCount
          climbs {
            ...CrewClimbFields
          }
        }
      }
      cursor
      hasMore
    }
  }
  ${SESSION_FEED_ITEM_FIELDS}
  ${CREW_CLIMB_FIELDS}
  ${CLIMB_VIDEO_FIELDS}
`;

export const GET_SESSION_DETAIL_WITH_ARTWORK = gql`
  query GetSessionDetailWithArtwork($sessionId: ID!) {
    sessionDetail(sessionId: $sessionId) {
      sessionId
      artworkScope
      sessionType
      sessionName
      ownerUserId
      participants {
        userId
        displayName
        avatarUrl
        sends
        flashes
        attempts
      }
      totalSends
      totalFlashes
      totalAttempts
      tickCount
      gradeDistribution {
        grade
        flash
        send
        attempt
      }
      boardTypes
      hardestGrade
      firstTickAt
      lastTickAt
      durationMinutes
      goal
      notes
      upvotes
      downvotes
      voteScore
      commentCount
      healthKitWorkoutId
      ticks {
        uuid
        userId
        climbUuid
        climbName
        boardType
        layoutId
        renderBoard {
          layoutId
          sizeId
          setIds
        }
        angle
        status
        attemptCount
        difficulty
        difficultyName
        boardseshDifficulty
        boardseshConfidence
        quality
        isMirror
        isBenchmark
        isNoMatch
        characteristics
        comment
        frames
        setterUsername
        climbedAt
        upvotes
        totalAttempts
        betaLinks {
          climbUuid
          link
          foreignUsername
          angle
          thumbnail
          isListed
          createdAt
          tickUuid
          # boardId is kept for BetaLinksGqlRow type parity and flows through
          # dedupeBetaLinks — it is not displayed by the session-detail carousel.
          boardId
        }
      }
    }
  }
`;

// Keep the public site independent of the native artwork capability.
export const GET_SESSION_DETAIL = GET_SESSION_DETAIL_WITH_ARTWORK.replace(
  'GetSessionDetailWithArtwork',
  'GetSessionDetail',
).replace('      artworkScope\n', '');

/**
 * The session screen of the app, which also has the videos. Nothing else that reads a session asks for those. It keeps
 * the name of the query it grew from: recorded answers to that one play back for it (`replaySessionPage`).
 */
export const GET_SESSION_PAGE = `${GET_SESSION_DETAIL_WITH_ARTWORK.replace(
  'GetSessionDetailWithArtwork',
  'GetSessionDetail',
).replace(
  '      artworkScope\n',
  `      artworkScope
      gymName
      videos {
        ...ClimbVideoFields
        largePosterUrl
        linksElsewhere
      }
`,
)}${CLIMB_VIDEO_FIELDS}`;

/** Only what names a log. A log without a session is on its day: `daily:<userId>:<date>`. */
export const GET_SESSION_LOG_NAMES = gql`
  query GetSessionLogNames($sessionId: ID!) {
    sessionDetail(sessionId: $sessionId) {
      ticks {
        uuid
        boardType
        climbUuid
        climbName
        layoutId
      }
    }
  }
`;

export const SET_SESSION_HEALTHKIT_WORKOUT_ID = gql`
  mutation SetSessionHealthKitWorkoutId($sessionId: ID!, $workoutId: String!) {
    setSessionHealthKitWorkoutId(sessionId: $sessionId, workoutId: $workoutId)
  }
`;

// ============================================
// Query Variable Types
// ============================================

export type GetSessionGroupedFeedQueryVariables = {
  input?: ActivityFeedInput;
};

export type GetActivityFeedQueryVariables = {
  input?: ActivityFeedInput;
};

export type GetActivityFeedQueryResponse = {
  activityFeed: ActivityFeedResult;
};

export type GetSessionGroupedFeedQueryResponse = {
  sessionGroupedFeed: SessionFeedResult;
};

export type GetSessionDetailQueryVariables = {
  sessionId: string;
};

export type GetSessionDetailQueryResponse = {
  sessionDetail: SessionDetail | null;
};

export type GetSessionLogNamesQueryResponse = {
  sessionDetail: {
    ticks: Pick<SessionDetailTick, 'uuid' | 'boardType' | 'climbUuid' | 'climbName' | 'layoutId'>[];
  } | null;
};
