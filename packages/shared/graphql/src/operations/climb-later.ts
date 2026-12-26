import { gql } from 'graphql-request';
import type {
  AddClimbLaterInput,
  ClearClimbLaterListInput,
  ClearClimbLaterListResult,
  ClimbLaterClearPreview,
  ClimbLaterEntry,
  RemoveClimbLaterInput,
} from '@boardsesh/shared-schema';

/** Every climb on the caller's own list, newest first, the sent ones included. */
export const GET_MY_CLIMB_LATER = gql`
  query MyClimbLater {
    myClimbLater {
      boardType
      climbUuid
      angle
      savedAt
      isSent
      savedUuids
    }
  }
`;

/**
 * For writes a phone queued before Climb later became the climber's favourites.
 * A climb is saved and taken off with `addFavorite` and `removeFavorite`.
 */
export const ADD_CLIMB_LATER = gql`
  mutation AddClimbLater($input: AddClimbLaterInput!) {
    addClimbLater(input: $input)
  }
`;

export const REMOVE_CLIMB_LATER = gql`
  mutation RemoveClimbLater($input: RemoveClimbLaterInput!) {
    removeClimbLater(input: $input)
  }
`;

/** Read when the confirm opens. Its `savedBefore` goes back with the clear, unchanged. */
export const GET_CLIMB_LATER_CLEAR_PREVIEW = gql`
  query ClimbLaterClearPreview {
    climbLaterClearPreview {
      climbCount
      sentCount
      savedBefore
    }
  }
`;

export const CLEAR_CLIMB_LATER_LIST = gql`
  mutation ClearClimbLaterList($input: ClearClimbLaterListInput!) {
    clearClimbLaterList(input: $input) {
      removed {
        boardType
        climbUuid
        savedUuids
      }
      confirmAgain
    }
  }
`;

export type GetMyClimbLaterQueryResponse = {
  myClimbLater: Array<Omit<ClimbLaterEntry, 'isMirror'>>;
};

export type AddClimbLaterMutationVariables = { input: AddClimbLaterInput };
export type AddClimbLaterMutationResponse = { addClimbLater: boolean };

export type RemoveClimbLaterMutationVariables = { input: RemoveClimbLaterInput };
export type RemoveClimbLaterMutationResponse = { removeClimbLater: boolean };

export type GetClimbLaterClearPreviewQueryResponse = { climbLaterClearPreview: ClimbLaterClearPreview };

export type ClearClimbLaterListMutationVariables = { input: ClearClimbLaterListInput };
export type ClearClimbLaterListMutationResponse = { clearClimbLaterList: ClearClimbLaterListResult };
