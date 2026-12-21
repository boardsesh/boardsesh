import { gql } from 'graphql-request';
import type { JoinCompInput, MyCompEntry } from '../generated/graphql';

export type { JoinCompInput, MyCompEntry } from '../generated/graphql';

// ============================================
// Gym comps: a climber's own entries (epic #8916, slices 7 and 8)
// ============================================
//
// Joining or claiming an entry is the climber's consent for the comp's judges
// to log their goes: once a category is over, each go that counts becomes a
// tick in their logbook. With the backend's `gym-comps` flag off every
// mutation answers FEATURE_DISABLED and `myCompEntries` answers [].

const MY_COMP_ENTRY_FIELDS = `
  compUuid
  categoryUuid
  entrantUuid
  divisionUuid
  screenName
  nameConsent
  runningOrder
  status
`;

/** The signed-in climber's entries in one comp, one per category. Empty when signed out. */
export const GET_MY_COMP_ENTRIES = gql`
  query GetMyCompEntries($compUuid: ID!) {
    myCompEntries(compUuid: $compUuid) {
      ${MY_COMP_ENTRY_FIELDS}
    }
  }
`;

export type GetMyCompEntriesQueryVariables = { compUuid: string };
export type GetMyCompEntriesQueryResponse = { myCompEntries: MyCompEntry[] };

export const JOIN_COMP = gql`
  mutation JoinComp($input: JoinCompInput!) {
    joinComp(input: $input) {
      ${MY_COMP_ENTRY_FIELDS}
    }
  }
`;

export type JoinCompMutationVariables = { input: JoinCompInput };
export type JoinCompMutationResponse = { joinComp: MyCompEntry };

/** False when there was no entry. CONFLICT once the category has started. */
export const LEAVE_COMP = gql`
  mutation LeaveComp($categoryUuid: ID!) {
    leaveComp(categoryUuid: $categoryUuid)
  }
`;

export type LeaveCompMutationVariables = { categoryUuid: string };
export type LeaveCompMutationResponse = { leaveComp: boolean };

/** BAD_USER_INPUT for an expired or altered code; CONFLICT when the entry or the category is taken. */
export const CLAIM_COMP_ENTRY = gql`
  mutation ClaimCompEntry($token: String!) {
    claimCompEntry(token: $token) {
      ${MY_COMP_ENTRY_FIELDS}
    }
  }
`;

export type ClaimCompEntryMutationVariables = { token: string };
export type ClaimCompEntryMutationResponse = { claimCompEntry: MyCompEntry };
