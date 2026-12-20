import { gql } from 'graphql-request';
import type {
  LogbookArrival,
  LogbookImportAudience,
  LogbookImportOffer,
  LogbookImportOfferEvent,
  LogbookImportStatus,
} from '../generated/graphql';

export type {
  ArrivalClimb,
  LogbookArrival,
  LogbookImportAudience,
  LogbookImportOffer,
  LogbookImportOfferEvent,
  LogbookImportState,
  LogbookImportStatus,
} from '../generated/graphql';

/** The once-only "bring your logbook" offer, or null when there is none to show. */
export const GET_LOGBOOK_IMPORT_OFFER = gql`
  query GetLogbookImportOffer($activeBoardType: String) {
    logbookImportOffer(activeBoardType: $activeBoardType) {
      audience
      boardType
      tickCount
      sendCount
      firstClimbedAt
    }
  }
`;

export type GetLogbookImportOfferQueryVariables = { activeBoardType: string | null };
export type GetLogbookImportOfferQueryResponse = { logbookImportOffer: LogbookImportOffer | null };

/** The offer before a new account's first board pick: its audience, or null for none. */
export const GET_LOGBOOK_IMPORT_OFFER_BEFORE_FIRST_BOARD = gql`
  query GetLogbookImportOfferBeforeFirstBoard {
    logbookImportOfferBeforeFirstBoard
  }
`;

export type GetLogbookImportOfferBeforeFirstBoardQueryResponse = {
  logbookImportOfferBeforeFirstBoard: LogbookImportAudience | null;
};

/** What the climber did with the offer: shown, taken or put off. The server keeps the first SHOWN. */
export const RECORD_LOGBOOK_IMPORT_OFFER = gql`
  mutation RecordLogbookImportOffer($event: LogbookImportOfferEvent!) {
    recordLogbookImportOffer(event: $event)
  }
`;

export type RecordLogbookImportOfferMutationVariables = { event: LogbookImportOfferEvent };
export type RecordLogbookImportOfferMutationResponse = { recordLogbookImportOffer: boolean };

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
