import { gql } from 'graphql-request';
import type { PlaylistClimbsResult } from './playlists';

/**
 * New benchmarks on the signed-in climber's boards, one shelf per fit, for the
 * Home shelf. See docs/data/new-benchmarks.md.
 */
export const GET_NEW_BENCHMARKS_FOR_ME = gql`
  query GetNewBenchmarksForMe($boardUuid: ID, $perBoard: Int) {
    newBenchmarksForMe(boardUuid: $boardUuid, perBoard: $perBoard) {
      fitKey
      boards {
        uuid
        name
        slug
        boardType
        layoutId
        sizeId
        setIds
        angle
        isAngleAdjustable
      }
      benchmarkTerm
      playlistUuid
      totalNew
      inGradeCount
      newestMarkedAt
      climbs {
        angle
        markedAt
        inGradeRange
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
  }
`;

export type NewBenchmarkShelfBoard = {
  uuid: string;
  name: string;
  slug: string;
  boardType: string;
  layoutId: number;
  sizeId: number;
  setIds: number[];
  angle: number;
  isAngleAdjustable: boolean;
};

export type NewBenchmarkClimb = {
  angle: number;
  markedAt: string;
  inGradeRange: boolean;
  climb: PlaylistClimbsResult['climbs'][number];
};

export type NewBenchmarkShelf = {
  fitKey: string;
  boards: NewBenchmarkShelfBoard[];
  /** 'verified' on Kilter, 'benchmark' elsewhere (`benchmarkTerm` in board-config). */
  benchmarkTerm: string;
  playlistUuid: string | null;
  totalNew: number;
  inGradeCount: number;
  newestMarkedAt: string;
  climbs: NewBenchmarkClimb[];
};

export type GetNewBenchmarksForMeQueryVariables = {
  boardUuid?: string | null;
  perBoard?: number;
};

export type GetNewBenchmarksForMeQueryResponse = {
  newBenchmarksForMe: NewBenchmarkShelf[];
};
