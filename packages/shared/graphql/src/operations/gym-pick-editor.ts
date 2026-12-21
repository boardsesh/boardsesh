import { gql } from 'graphql-request';
import type { PlaylistGradeSummary } from './playlists';

/**
 * The staff editor's documents for gym picks (docs/product/gym-picks.md): the
 * picks as staff see them, the lists staff can pick for one board, and the save
 * that replaces the whole ordered list. The climber-facing read is a separate
 * document, so the editor's extra fields never ride on every gym page view.
 */

/** One pick as the editor draws it. Shared by the read and the save's answer, so a save can replace the cache. */
const GYM_PICK_EDITOR_FIELDS = `
  position
  fitCount
  angle
  isVisibleToClimbers
  shownToViewer
  board {
    uuid
    name
    boardType
    layoutId
    sizeId
    setIds
    angle
  }
  playlist {
    uuid
    name
    boardType
    layoutId
    color
    icon
    climbCount
    gradeSummary {
      gradedClimbCount
      p10Difficulty
      p90Difficulty
    }
    creator {
      userId
      displayName
    }
  }
`;

const GYM_PICK_OPTION_PLAYLIST_FIELDS = `
  uuid
  name
  boardType
  layoutId
  color
  icon
  climbCount
  gradeSummary {
    gradedClimbCount
    p10Difficulty
    p90Difficulty
  }
  creator {
    userId
    displayName
  }
`;

export const GYM_PICKS_FOR_EDITOR = gql`
  query GymPicksForEditor($gymUuid: ID!) {
    gymPicks(gymUuid: $gymUuid) {
      ${GYM_PICK_EDITOR_FIELDS}
    }
  }
`;

export const GYM_PICK_OPTIONS = gql`
  query GymPickOptions($input: GymPickOptionsInput!) {
    gymPickOptions(input: $input) {
      options {
        fitCount
        angle
        playlist {
          ${GYM_PICK_OPTION_PLAYLIST_FIELDS}
        }
      }
      nextCursor
    }
  }
`;

export const SET_GYM_PICKS = gql`
  mutation SetGymPicks($input: SetGymPicksInput!) {
    setGymPicks(input: $input) {
      ${GYM_PICK_EDITOR_FIELDS}
    }
  }
`;

/** The board a pick binds, as the editor selects it. */
export type GymPickEditorBoard = {
  uuid: string;
  name: string;
  boardType: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
  angle: number;
};

/** A list as the editor and the add sheet select it. */
export type GymPickEditorPlaylist = {
  uuid: string;
  name: string;
  boardType: string;
  layoutId: number | null;
  color: string | null;
  icon: string | null;
  climbCount: number;
  gradeSummary: PlaylistGradeSummary | null;
  creator: { userId: string; displayName: string } | null;
};

export type GymPickForEditor = {
  position: number;
  /** How many of the list's climbs light on the board. Filled for staff. */
  fitCount: number | null;
  /** The one angle the fitting climbs share; null when mixed or none fit. */
  angle: number | null;
  /** False: a climber can't open the list or see the board right now ("Private now"). */
  isVisibleToClimbers: boolean;
  shownToViewer: boolean;
  board: GymPickEditorBoard;
  playlist: GymPickEditorPlaylist;
};

export type GymPickOptionForEditor = {
  /** How many of its climbs light on the board. */
  fitCount: number;
  angle: number | null;
  playlist: GymPickEditorPlaylist;
};

export type GymPicksForEditorQueryVariables = { gymUuid: string };
export type GymPicksForEditorQueryResponse = { gymPicks: GymPickForEditor[] };

export type GymPickOptionsQueryVariables = {
  input: { gymUuid: string; boardUuid: string; search?: string | null; cursor?: string | null };
};
export type GymPickOptionsQueryResponse = {
  gymPickOptions: { options: GymPickOptionForEditor[]; nextCursor: string | null };
};

export type SetGymPicksMutationVariables = {
  input: { gymUuid: string; picks: Array<{ boardUuid: string; playlistUuid: string }> };
};
export type SetGymPicksMutationResponse = { setGymPicks: GymPickForEditor[] };
