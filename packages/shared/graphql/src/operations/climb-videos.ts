import { gql } from 'graphql-request';

export type {
  ClimbVideo,
  ClimbVideoAccess,
  ClimbVideoBoard,
  ClimbVideoBoardChoices,
  ClimbVideoCount,
  ClimbVideoCountInput,
  ClimbVideoFailure,
  ClimbVideoFeed,
  ClimbVideoFeedItem,
  ClimbVideoFeedReason,
  ClimbVideoPlayback,
  ClimbVideoPlaybackItem,
  ClimbVideoState,
  ClimbVideoUpload,
  ClimbVideoWallSize,
  CrewVideoRing,
  LogExtras,
  PostClimbVideoInput,
} from '../generated/graphql';

// Beta videos posted to a climb (docs/operations/hosted-beta.md). An older backend
// has none of these fields, so an app that asks for them needs the new one live.

export const GET_CLIMB_VIDEO_ACCESS = gql`
  query ClimbVideoAccess {
    climbVideoAccess {
      canPost
      canWatch
      commentsOpen
      postingStopped
      rulesAccepted
      rulesVersion
    }
  }
`;

/** `linksElsewhere` is only in the lists that cards are made of. The logs show no links, and need not ask. */
export const CLIMB_VIDEO_FIELDS = gql`
  fragment ClimbVideoFields on ClimbVideo {
    id
    boardName
    climbUuid
    climbName
    logUuid
    layoutId
    difficulty
    angle
    isMirror
    state
    failure
    isMine
    climber {
      id
      displayName
      avatarUrl
    }
    postedAt
    durationMs
    width
    height
    hasAudio
    posterUrl
    removedReason
    removedUntil
    appeal
    board {
      uuid
      name
      gymUuid
      gymName
      seenBy
    }
    namesLostBoard
    wallSize {
      id
      label
    }
    likeCount
    viewerLiked
    commentCount
  }
`;

export const GET_CLIMB_VIDEOS = gql`
  query ClimbVideos($boardName: String!, $climbUuid: String!) {
    climbVideos(boardName: $boardName, climbUuid: $climbUuid) {
      ...ClimbVideoFields
      linksElsewhere
    }
  }
  ${CLIMB_VIDEO_FIELDS}
`;

export const GET_USER_VIDEOS = gql`
  query UserVideos($userId: ID!, $limit: Int, $offset: Int) {
    userVideos(userId: $userId, limit: $limit, offset: $offset) {
      ...ClimbVideoFields
      linksElsewhere
    }
  }
  ${CLIMB_VIDEO_FIELDS}
`;

/** For a video from a notice or a link. Null when there is nothing to show this climber. */
export const GET_CLIMB_VIDEO = gql`
  query ClimbVideo($id: ID!) {
    climbVideo(id: $id) {
      ...ClimbVideoFields
      linksElsewhere
    }
  }
  ${CLIMB_VIDEO_FIELDS}
`;

/** Videos on many climbs of one type of board. Pass `endCursor` as `after` for the next page. */
export const GET_CLIMB_VIDEO_FEED = gql`
  query ClimbVideoFeed($boardName: String!, $layoutId: Int!, $angle: Int!, $first: Int, $after: String) {
    climbVideoFeed(boardName: $boardName, layoutId: $layoutId, angle: $angle, first: $first, after: $after) {
      items {
        reason
        video {
          ...ClimbVideoFields
          linksElsewhere
        }
      }
      endCursor
      hasMore
      openForHome
    }
  }
  ${CLIMB_VIDEO_FIELDS}
`;

/** Videos by others on at most 20 climbs, in the order asked for. `videos` has the 3 newest, `newest` the first of them. */
export const GET_CLIMB_VIDEO_COUNTS = gql`
  query ClimbVideoCounts($climbs: [ClimbVideoCountInput!]!) {
    climbVideoCounts(climbs: $climbs) {
      boardName
      climbUuid
      count
      unwatchedCount
      newSinceCount
      newest {
        id
        postedAt
      }
      videos {
        ...ClimbVideoFields
      }
    }
  }
  ${CLIMB_VIDEO_FIELDS}
`;

/** Climbers they follow with videos of the last 14 days, for the rings on Home. Signed in only. */
export const GET_CREW_VIDEO_RINGS = gql`
  query CrewVideoRings($first: Int) {
    crewVideoRings(first: $first) {
      climber {
        id
        displayName
        avatarUrl
      }
      latestPostedAt
      unwatchedCount
      unwatchedVideoIds
      videos {
        ...ClimbVideoFields
      }
    }
  }
  ${CLIMB_VIDEO_FIELDS}
`;

/** Ask when somebody presses play, and again once `expiresAt` has passed. */
export const GET_CLIMB_VIDEO_PLAYBACK = gql`
  query ClimbVideoPlayback($id: ID!) {
    climbVideoPlayback(id: $id) {
      hlsUrl
      mp4Url
      posterUrl
      expiresAt
    }
  }
`;

/** For the videos around the one on the screen, at most 10. What may not be watched is missing from the answer. */
export const GET_CLIMB_VIDEO_PLAYBACKS = gql`
  query ClimbVideoPlaybacks($ids: [ID!]!) {
    climbVideoPlaybacks(ids: $ids) {
      id
      playback {
        hlsUrl
        mp4Url
        posterUrl
        expiresAt
      }
    }
  }
`;

/** The same input again resumes the upload: fresh links, and the parts that are there. */
export const POST_CLIMB_VIDEO = gql`
  mutation PostClimbVideo($input: PostClimbVideoInput!) {
    postClimbVideo(input: $input) {
      id
      state
      failure
      partSize
      urls
      uploadedParts
    }
  }
`;

/** Send the bundled text version independently of the version the server requested. */
export const ACCEPT_CLIMB_VIDEO_RULES = gql`
  mutation AcceptClimbVideoRules($version: Int!, $displayedVersion: Int!) {
    acceptClimbVideoRules(version: $version, displayedVersion: $displayedVersion)
  }
`;

export const DELETE_CLIMB_VIDEO = gql`
  mutation DeleteClimbVideo($id: ID!) {
    deleteClimbVideo(id: $id)
  }
`;

/** Takes a comment off the climber's own video. */
export const REMOVE_COMMENT_FROM_CLIMB_VIDEO = gql`
  mutation RemoveCommentFromClimbVideo($commentUuid: ID!) {
    removeCommentFromClimbVideo(commentUuid: $commentUuid)
  }
`;

/** Which boards a video of this climb can name, which of them climbers get to see, and the sizes of wall for one without a board. */
export const GET_CLIMB_VIDEO_BOARDS = gql`
  query ClimbVideoBoards($boardName: String!, $climbUuid: String!, $alsoBoardUuids: [ID!]) {
    climbVideoBoards(boardName: $boardName, climbUuid: $climbUuid, alsoBoardUuids: $alsoBoardUuids) {
      boards {
        uuid
        name
        gymUuid
        gymName
        seenBy
      }
      loggedOnUuid
      wallSizes {
        id
        label
      }
    }
  }
`;

/**
 * The same for a video of one log, whose board comes first. A server from before `tickUuid` refuses all of this
 * document, so whoever sends it falls back to `GET_CLIMB_VIDEO_BOARDS`.
 */
export const GET_CLIMB_VIDEO_BOARDS_FOR_LOG = gql`
  query ClimbVideoBoardsForLog($boardName: String!, $climbUuid: String!, $alsoBoardUuids: [ID!], $tickUuid: ID) {
    climbVideoBoards(
      boardName: $boardName
      climbUuid: $climbUuid
      alsoBoardUuids: $alsoBoardUuids
      tickUuid: $tickUuid
    ) {
      boards {
        uuid
        name
        gymUuid
        gymName
        seenBy
      }
      loggedOnUuid
      wallSizes {
        id
        label
      }
    }
  }
`;

export const SET_CLIMB_VIDEO_BOARD = gql`
  mutation SetClimbVideoBoard($id: ID!, $boardUuid: ID) {
    setClimbVideoBoard(id: $id, boardUuid: $boardUuid) {
      ...ClimbVideoFields
    }
  }
  ${CLIMB_VIDEO_FIELDS}
`;

/** Says how big the wall was instead of which board. A document of its own, because an older server refuses the argument. */
export const SET_CLIMB_VIDEO_WALL_SIZE = gql`
  mutation SetClimbVideoWallSize($id: ID!, $wallSizeId: Int!) {
    setClimbVideoBoard(id: $id, wallSizeId: $wallSizeId) {
      ...ClimbVideoFields
    }
  }
  ${CLIMB_VIDEO_FIELDS}
`;

/** Puts a video on another log of the same climber and climb. From then on it is for whoever can read that log. */
export const SET_CLIMB_VIDEO_LOG = gql`
  mutation SetClimbVideoLog($id: ID!, $tickUuid: ID!) {
    setClimbVideoLog(id: $id, tickUuid: $tickUuid) {
      ...ClimbVideoFields
    }
  }
  ${CLIMB_VIDEO_FIELDS}
`;

/** How many videos would go with these logs. For the climber's own logs, 100 at most. */
export const GET_LOG_VIDEO_COUNTS = gql`
  query LogVideoCounts($tickUuids: [ID!]!) {
    logExtras(tickUuids: $tickUuids) {
      tickUuid
      videoCount
    }
  }
`;

/** Deletes a log and the videos on it. Only for a climber who was told so. */
export const DELETE_TICK_WITH_VIDEOS = gql`
  mutation DeleteTickWithVideos($uuid: ID!) {
    deleteTick(uuid: $uuid, withVideos: true)
  }
`;
