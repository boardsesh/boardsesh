import { gql } from 'graphql-request';
import type { LogbookArrival, LogbookImportStatus } from '../generated/graphql';

export type { ArrivalClimb, LogbookArrival, LogbookImportState, LogbookImportStatus } from '../generated/graphql';

/** One row per board brand the climber linked, asked to import or imported into. */
export const GET_LOGBOOK_IMPORTS = gql`
  query GetLogbookImports {
    logbookImports {
      boardType
      state
      ticksAdded
      startedAt
      finishedAt
      arrivalSeenAt
    }
  }
`;

export type GetLogbookImportsQueryResponse = { logbookImports: LogbookImportStatus[] };

/** The imported part of one brand's logbook, for the arrival replay and its Home card. */
export const GET_LOGBOOK_ARRIVAL = gql`
  query GetLogbookArrival($boardType: String!) {
    logbookArrival(boardType: $boardType) {
      boardType
      tickCount
      sendCount
      flashCount
      firstClimbedAt
      hardestSend {
        ...ArrivalClimbFields
      }
      goToClimb {
        ...ArrivalClimbFields
      }
      goToSendCount
      gradeCounts {
        difficulty
        count
      }
      seenAt
    }
  }

  fragment ArrivalClimbFields on ArrivalClimb {
    climbUuid
    name
    angle
    isMirror
    difficulty
    frames
    layoutId
    renderBoard {
      layoutId
      sizeId
      setIds
    }
    climbedAt
  }
`;

export type GetLogbookArrivalQueryVariables = { boardType: string };
export type GetLogbookArrivalQueryResponse = { logbookArrival: LogbookArrival | null };

/** The climber closed the arrival replay for one brand; the Home card goes away on every install. */
export const MARK_LOGBOOK_ARRIVAL_SEEN = gql`
  mutation MarkLogbookArrivalSeen($boardType: String!) {
    markLogbookArrivalSeen(boardType: $boardType)
  }
`;

export type MarkLogbookArrivalSeenMutationVariables = { boardType: string };
export type MarkLogbookArrivalSeenMutationResponse = { markLogbookArrivalSeen: boolean };
