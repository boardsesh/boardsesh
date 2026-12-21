import { gql } from 'graphql-request';
import type { BoardUpcomingComp, Comp } from '../generated/graphql';

export type { BoardUpcomingComp, Comp, CompCallKind } from '../generated/graphql';

// ============================================
// Gym comps: what climbers and spectators read (epic #8916, slice 7)
// ============================================
//
// Kept apart from the setup and live documents so the climber screens can be
// hidden by a backend rollback on their own: every read answers null while the
// backend's `gym-comps` flag is off.

/** The board's live comp, or its next one within 7 days. Cached for 5 minutes per board on the server. */
export const GET_BOARD_UPCOMING_COMP = gql`
  query GetBoardUpcomingComp($boardUuid: ID!) {
    boardUpcomingComp(boardUuid: $boardUuid) {
      uuid
      gymUuid
      boardUuid
      name
      startsAt
      status
      registrationUrl
      categoryCount
    }
  }
`;

export type GetBoardUpcomingCompQueryVariables = { boardUuid: string };
export type GetBoardUpcomingCompQueryResponse = { boardUpcomingComp: BoardUpcomingComp | null };

/** A comp as everyone sees it: rungs only once lit, names only with consent. Null for a draft. */
export const GET_PUBLIC_COMP = gql`
  query GetPublicComp($compUuid: ID!) {
    comp(compUuid: $compUuid) {
      uuid
      gymUuid
      boardUuid
      boardName
      name
      description
      registrationUrl
      startsAt
      status
      categories {
        uuid
        name
        angle
        lives
        format
        status
        position
        plannedStartAt
        divisions {
          uuid
          name
          startRungPosition
          position
        }
        revealedRungs {
          uuid
          position
          climbUuid
          mirrored
          gradeLabel
          state
          climbName
          frames
        }
        entrants {
          uuid
          divisionUuid
          screenName
          runningOrder
          status
        }
      }
    }
  }
`;

export type GetPublicCompQueryVariables = { compUuid: string };
export type GetPublicCompQueryResponse = { comp: Comp | null };
