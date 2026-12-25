import { gql } from 'graphql-request';
import type { AddClimbLaterInput, ClimbLaterEntry, RemoveClimbLaterInput } from '@boardsesh/shared-schema';

/** The caller's own saves, newest first, without the climbs they have sent since. */
export const GET_MY_CLIMB_LATER = gql`
  query MyClimbLater {
    myClimbLater {
      boardType
      climbUuid
      angle
      isMirror
      savedAt
    }
  }
`;

export const ADD_CLIMB_LATER = gql`
  mutation AddClimbLater($input: AddClimbLaterInput!) {
    addClimbLater(input: $input)
  }
`;

/** Pass the `savedAt` of the save being removed, so a newer one made on another phone stays. */
export const REMOVE_CLIMB_LATER = gql`
  mutation RemoveClimbLater($input: RemoveClimbLaterInput!) {
    removeClimbLater(input: $input)
  }
`;

/** Pass the time the climber looked at the list, so a save made since stays. */
export const CLEAR_CLIMB_LATER = gql`
  mutation ClearClimbLater($savedBefore: String!) {
    clearClimbLater(savedBefore: $savedBefore)
  }
`;

export type GetMyClimbLaterQueryResponse = {
  myClimbLater: ClimbLaterEntry[];
};

export type AddClimbLaterMutationVariables = { input: AddClimbLaterInput };
export type AddClimbLaterMutationResponse = { addClimbLater: boolean };

export type RemoveClimbLaterMutationVariables = { input: RemoveClimbLaterInput };
export type RemoveClimbLaterMutationResponse = { removeClimbLater: boolean };

export type ClearClimbLaterMutationVariables = { savedBefore: string };
export type ClearClimbLaterMutationResponse = { clearClimbLater: number };
