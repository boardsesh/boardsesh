import { gql } from 'graphql-request';
import type { PlaylistCoverClimb, PlaylistGradeSummary } from './playlists';
import type { GymBoardForSwitcher } from './gyms';
import { GYM_SWITCHER_BOARD_FIELDS } from './gym-board-fields';

// Gym picks (epic #8915, docs/product/gym-picks.md): public lists a gym's staff
// chose for climbers new to its boards. `gymPicks` is open to everyone and
// lives outside the `Gym` type, so an older backend only hides the section.

/**
 * A gym's picks in order, as the "New here?" shelf draws them. The board is the
 * switcher's row, so a tap binds it like a tap on a gym board row; the list
 * carries what its grade cover and its card need. `fitCount` and `angle` are
 * filled for staff only.
 */
export const GET_GYM_PICKS = gql`
  query GetGymPicks($gymUuid: ID!) {
    gymPicks(gymUuid: $gymUuid) {
      position
      fitCount
      angle
      isVisibleToClimbers
      shownToViewer
      board {
        ${GYM_SWITCHER_BOARD_FIELDS}
      }
      playlist {
        uuid
        boardType
        layoutId
        name
        color
        icon
        climbCount
        gradeSummary {
          gradedClimbCount
          p10Difficulty
          p90Difficulty
        }
        coverClimbs(limit: 1) {
          uuid
          frames
          layoutId
          compatibleSizeIds
        }
      }
    }
  }
`;

/** The list a pick opens, as GET_GYM_PICKS selects it. */
export type GymPickPlaylist = {
  uuid: string;
  boardType: string;
  layoutId?: number | null;
  name: string;
  color?: string | null;
  icon?: string | null;
  climbCount: number;
  /** Null when no climb on it has a grade yet. */
  gradeSummary?: PlaylistGradeSummary | null;
  coverClimbs?: PlaylistCoverClimb[];
};

/** One row of GET_GYM_PICKS. */
export type GymPickRow = {
  /** 0-based place in the gym's order, counted over the picks this viewer receives. */
  position: number;
  /** Staff only; null for everyone else. */
  fitCount: number | null;
  /** Staff only; null for everyone else, and when the fitting climbs are at more than one angle. */
  angle: number | null;
  isVisibleToClimbers: boolean;
  shownToViewer: boolean;
  board: GymBoardForSwitcher;
  playlist: GymPickPlaylist;
};

export type GetGymPicksQueryVariables = {
  gymUuid: string;
};

export type GetGymPicksQueryResponse = {
  gymPicks: GymPickRow[];
};
