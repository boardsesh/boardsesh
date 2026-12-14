// The "bring your logbook" offer: one read and one write, shared by the launch
// gate, the first run before the board pick (use-open-first-board.ts) and the pages.
import {
  GET_LOGBOOK_IMPORT_OFFER,
  GET_LOGBOOK_IMPORT_OFFER_BEFORE_FIRST_BOARD,
  RECORD_LOGBOOK_IMPORT_OFFER,
  type GetLogbookImportOfferBeforeFirstBoardQueryResponse,
  type GetLogbookImportOfferQueryResponse,
  type GetLogbookImportOfferQueryVariables,
  type LogbookImportOffer,
  type LogbookImportOfferEvent,
  type RecordLogbookImportOfferMutationResponse,
  type RecordLogbookImportOfferMutationVariables,
} from '@boardsesh/graphql/operations';
import { getHttpClient } from '../graphql/client';
import { stashFirstBoardLogbookOffer, stashLogbookOffer } from './logbook-offer-session';

/** The page's cache entry. It starts from the offer its opener read (logbook-offer-session.ts). */
export const LOGBOOK_IMPORT_OFFER_QUERY_KEY = ['logbookImportOffer'] as const;

export async function fetchLogbookImportOffer(activeBoardType: string | null): Promise<LogbookImportOffer | null> {
  const data = await getHttpClient().request<GetLogbookImportOfferQueryResponse, GetLogbookImportOfferQueryVariables>(
    GET_LOGBOOK_IMPORT_OFFER,
    { activeBoardType },
  );
  return data.logbookImportOffer;
}

/** Asks the server afresh and keeps the answer for the page. Rejects on any failure. */
export async function loadLogbookImportOffer(activeBoardType: string | null): Promise<LogbookImportOffer | null> {
  const offer = await fetchLogbookImportOffer(activeBoardType);
  stashLogbookOffer(offer);
  return offer;
}

/**
 * Before a new account's first board pick: whether the server has the offer,
 * kept for the "Which app did you log on?" page. Rejects on any failure.
 */
export async function loadFirstBoardLogbookOffer(): Promise<boolean> {
  const data = await getHttpClient().request<GetLogbookImportOfferBeforeFirstBoardQueryResponse>(
    GET_LOGBOOK_IMPORT_OFFER_BEFORE_FIRST_BOARD,
  );
  const offered = data.logbookImportOfferBeforeFirstBoard !== null;
  stashFirstBoardLogbookOffer(offered);
  return offered;
}

/**
 * Records what the climber did. Fire and forget: the server keeps the first
 * SHOWN, so a lost write only means the offer may come back once more.
 */
export function recordLogbookImportOffer(event: LogbookImportOfferEvent): void {
  void getHttpClient()
    .request<RecordLogbookImportOfferMutationResponse, RecordLogbookImportOfferMutationVariables>(
      RECORD_LOGBOOK_IMPORT_OFFER,
      { event },
    )
    .catch(() => undefined);
}
