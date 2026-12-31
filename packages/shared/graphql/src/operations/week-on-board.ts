import { gql } from 'graphql-request';
import type {
  BoardLevel,
  WeekOnBoardGrades,
  WeekOnBoardInput,
  WeekOnBoardReason,
  WeekOnBoardStep,
} from '../generated/graphql';
import type { GetSmartPlaylistInput, PlaylistClimbsResult, SmartPlaylistMeta } from './playlists';

/**
 * This week on one of the climber's boards: the top of Trending and of New, for Home
 * (docs/data/trending.md, "The lists").
 */
export const GET_WEEK_ON_BOARD = gql`
  query GetWeekOnBoard($input: WeekOnBoardInput!) {
    weekOnBoard(input: $input) {
      level {
        boardType
        layoutId
        minGrade
        maxGrade
        source
        bestGrade
      }
      trending {
        ...WeekOnBoardListFields
      }
      new {
        ...WeekOnBoardListFields
      }
    }
  }
  fragment WeekOnBoardListFields on WeekOnBoardList {
    step
    grades {
      minGrade
      maxGrade
    }
    totalCount
    climbs {
      reason {
        climbUuid
        isNew
        countKind
        count
        usualCount
        sends
        firstAscentAt
        topAngle
        grade
        gradeSource
        tag
        isSetterFollowed
        followedClimberCount
        followedClimbers {
          id
          displayName
          avatarUrl
        }
      }
      climb {
        uuid
        layoutId
        boardType
        setter_username
        name
        description
        frames
        framesCount
        framesPace
        controllerRouteUuid
        angle
        statsAngle
        ascensionist_count
        difficulty
        quality_average
        stars
        difficulty_error
        benchmark_difficulty
        boardseshDifficulty
        boardseshConfidence
        compatibleSizeIds
        characteristics
        is_no_match
      }
    }
  }
`;

/**
 * The full Trending or New list, with a reason for each climb. Its own operation, so
 * `GET_SMART_PLAYLIST` keeps the text the screenshot recordings are keyed on.
 */
export const GET_WEEK_ON_BOARD_PLAYLIST = gql`
  query GetWeekOnBoardPlaylist($input: GetSmartPlaylistInput!) {
    smartPlaylist(input: $input) {
      meta {
        type
        userId
        userName
        userAvatar
        climbCount
      }
      step
      reasons {
        climbUuid
        isNew
        countKind
        count
        usualCount
        sends
        firstAscentAt
        topAngle
        grade
        gradeSource
        tag
        isSetterFollowed
        followedClimberCount
        followedClimbers {
          id
          displayName
          avatarUrl
        }
      }
      climbs {
        uuid
        layoutId
        boardType
        setter_username
        name
        description
        frames
        framesCount
        framesPace
        controllerRouteUuid
        angle
        statsAngle
        ascensionist_count
        difficulty
        quality_average
        stars
        difficulty_error
        benchmark_difficulty
        boardseshDifficulty
        boardseshConfidence
        compatibleSizeIds
        characteristics
        is_no_match
      }
      totalCount
      hasMore
    }
  }
`;

type ListedClimb = PlaylistClimbsResult['climbs'][number];

export type WeekOnBoardClimbResult = { climb: ListedClimb; reason: WeekOnBoardReason };

export type WeekOnBoardListResult = {
  step?: WeekOnBoardStep | null;
  grades?: WeekOnBoardGrades | null;
  totalCount: number;
  climbs: WeekOnBoardClimbResult[];
};

export type GetWeekOnBoardQueryVariables = { input: WeekOnBoardInput };

export type GetWeekOnBoardQueryResponse = {
  weekOnBoard: { level?: BoardLevel | null; trending: WeekOnBoardListResult; new: WeekOnBoardListResult };
};

export type GetWeekOnBoardPlaylistQueryVariables = {
  input: GetSmartPlaylistInput & { type: 'RECOMMENDED_TRENDING' | 'RECOMMENDED_FRESH' };
};

export type GetWeekOnBoardPlaylistQueryResponse = {
  smartPlaylist: {
    meta: SmartPlaylistMeta;
    step?: WeekOnBoardStep | null;
    /** In the order of `climbs`, one for each. */
    reasons?: WeekOnBoardReason[] | null;
    climbs: ListedClimb[];
    totalCount: number;
    hasMore: boolean;
  };
};
