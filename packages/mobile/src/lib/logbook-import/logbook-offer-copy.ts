// What the once-only "bring your logbook" page says, as data. The audience the
// server picked decides the title; the brand decides the body and the trust
// lines. Pure, so every branch is tested; the page only turns these into words.
import type { LogbookImportAudience } from '@boardsesh/graphql/operations';
import { isLogbookImportBrand, type LogbookImportBrand } from './logbook-import-model';

/** The offer fields the copy reads. A structural subset of `LogbookImportOffer`. */
export type LogbookOfferCopyInput = {
  audience: LogbookImportAudience;
  /** Null on the brandless offer a new account gets before its first pick; this page never shows that one. */
  boardType?: string | null;
  sendCount: number;
  firstClimbedAt?: string | null;
};

/** Which title the page shows. */
export type LogbookOfferTitle =
  /** "Got a Kilter logbook already?" */
  | { kind: 'new-account' }
  /** "8 sends here. Bring the rest." */
  | { kind: 'few-sends'; sendCount: number }
  /** "140 sends since March. What about before?" */
  | { kind: 'sends-since'; sendCount: number; since: Date }
  /** "Climbing here since March. What about before?" (ticks, but none of them sends) */
  | { kind: 'climbing-since'; since: Date };

/** What comes over: Aurora apps carry sends, attempts and circuits; MoonBoard sends, favorites and lists. */
export type LogbookOfferBody = 'aurora' | 'moonboard';

export type LogbookOfferCopy = {
  brand: LogbookImportBrand;
  title: LogbookOfferTitle;
  body: LogbookOfferBody;
};

function parseDate(value: string | null | undefined): Date | null {
  if (!value) {
    return null;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function countTitle(sendCount: number): LogbookOfferTitle {
  return sendCount > 0 ? { kind: 'few-sends', sendCount } : { kind: 'new-account' };
}

export function logbookOfferTitle(offer: LogbookOfferCopyInput): LogbookOfferTitle {
  const sendCount = Math.max(0, Math.floor(offer.sendCount));
  switch (offer.audience) {
    case 'NEW_ACCOUNT':
      return { kind: 'new-account' };
    case 'FEW_TICKS':
      // "0 sends here" reads like a scolding; a climber with none gets the welcome.
      return countTitle(sendCount);
    case 'STARTED_FROM_ZERO': {
      const since = parseDate(offer.firstClimbedAt);
      if (since === null) {
        return countTitle(sendCount);
      }
      return sendCount > 0 ? { kind: 'sends-since', sendCount, since } : { kind: 'climbing-since', since };
    }
  }
}

/**
 * The page's copy, or null when the server named a board Boardsesh cannot copy
 * from (an older or newer server than this app): then the page never shows.
 */
export function logbookOfferCopy(offer: LogbookOfferCopyInput): LogbookOfferCopy | null {
  if (!isLogbookImportBrand(offer.boardType)) {
    return null;
  }
  return {
    brand: offer.boardType,
    title: logbookOfferTitle(offer),
    body: offer.boardType === 'moonboard' ? 'moonboard' : 'aurora',
  };
}

/**
 * How "since" is written: the month alone within the current year ("March"),
 * the month and year before it ("March 2025"), so a two-year-old start never
 * reads as this spring.
 */
export function logbookOfferSinceFormat(since: Date, now: Date): Intl.DateTimeFormatOptions {
  return since.getFullYear() === now.getFullYear() ? { month: 'long' } : { month: 'long', year: 'numeric' };
}
