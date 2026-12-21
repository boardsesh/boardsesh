import { gql } from 'graphql-request';
import type { BoardSetupSource } from '@boardsesh/shared-schema';

/**
 * Where each of a gym's boards got its setup, for the gym finder's place card.
 * A separate document on purpose: a backend from before `setupSource` fails
 * this query alone, and the card falls back to "Setup not confirmed" while the
 * board list (GET_GYM_BOARDS) still loads. No client reads it yet.
 */
export const GYM_BOARD_SETUPS = gql`
  query GymBoardSetups($gymUuid: ID!) {
    gymBoards(gymUuid: $gymUuid) {
      uuid
      setupSource
    }
  }
`;

export type GymBoardSetup = { uuid: string; setupSource: BoardSetupSource | null };

export type GymBoardSetupsQueryResponse = { gymBoards: GymBoardSetup[] };
export type GymBoardSetupsQueryVariables = { gymUuid: string };
