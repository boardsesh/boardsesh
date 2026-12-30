import { gql } from 'graphql-request';
import type { PlaylistCoverClimb, PlaylistGradeSummary } from './playlists';
import type { GymBoardForSwitcher } from './gyms';
import { GYM_SWITCHER_BOARD_FIELDS } from './gym-board-fields';

// Gym picks (epic #8915, docs/product/gym-picks.md): public lists a gym's staff
// chose for climbers new to its boards. `gymPicks` is open to everyone and
// lives outside the `Gym` type, so an older backend only hides the section.

const GYM_PICK_FIELDS = `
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
`;

/**
 * A gym's picks in order, as the "New here?" shelf draws them. The board is the
 * switcher's row, so a tap binds it like a tap on a gym board row; the list
 * carries what its grade cover and its card need. `fitCount` and `angle` are
 * filled for staff only.
 */
export const GET_GYM_PICKS = gql`
  query GetGymPicks($gymUuid: ID!) {
    gymPicks(gymUuid: $gymUuid) {${GYM_PICK_FIELDS}}
  }
`;

/**
 * The same picks for the gym's section on Home, where a regular gets them too.
 * The answer has the shape of GET_GYM_PICKS (`GetGymPicksQueryResponse`), but
 * not always the same rows: cache it under its own key.
 */
export const GET_GYM_PICKS_FOR_HOME = gql`
  query GetGymPicksForHome($gymUuid: ID!) {
    gymPicks(gymUuid: $gymUuid, surface: HOME) {${GYM_PICK_FIELDS}}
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

/**
 * The www gym page's "New here?" list: only what a row prints (the list's name,
 * climb count and grade band, the board's name) and the two flags that decide
 * whether a climber may see it. No cover climb and no switcher board, so a gym
 * page view reads no frames it never draws.
 */
export const GET_GYM_PICKS_FOR_PAGE = gql`
  query GetGymPicksForPage($gymUuid: ID!) {
    gymPicks(gymUuid: $gymUuid) {
      position
      isVisibleToClimbers
      shownToViewer
      board {
        uuid
        name
        boardType
      }
      playlist {
        uuid
        name
        boardType
        climbCount
        gradeSummary {
          p10Difficulty
          p90Difficulty
        }
      }
    }
  }
`;

/** One row of GET_GYM_PICKS_FOR_PAGE. */
export type GymPagePickRow = {
  position: number;
  isVisibleToClimbers: boolean;
  shownToViewer: boolean;
  board: { uuid: string; name: string; boardType: string };
  playlist: {
    uuid: string;
    name: string;
    boardType: string;
    climbCount: number;
    /** Null when no climb on it has a grade yet. */
    gradeSummary?: { p10Difficulty: number; p90Difficulty: number } | null;
  };
};

export type GetGymPicksForPageQueryResponse = {
  gymPicks: GymPagePickRow[];
};
