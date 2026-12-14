// When the once-only "bring your logbook" page opens at launch, as a pure
// function. It joins the launch sequence the MoonBoard invite already uses
// (consent, the first-board picker, the MoonBoard invite) with the same inputs,
// and adds the two this page needs: the server's offer and "nothing else has
// taken the screen this launch".
//
// "Once" lives on the server: the page records SHOWN on first paint and the
// offer is null from then on, on every install. The local guard here only stops
// a second show inside one launch, before that write lands.
import { isLogbookImportBrand } from './logbook-import-model';

/** The offer fields the gate reads. A structural subset of `LogbookImportOffer`. */
export type LogbookOfferGateOffer = { boardType?: string | null };

export type LogbookOfferGateInput = {
  /** `logbook-import-onboarding` is on for this climber. */
  enabled: boolean;
  signedIn: boolean;
  /** Launch settled, flags resolved and the consent answer in. */
  ready: boolean;
  /** The signed-in account; `undefined` while the profile loads. */
  userId: string | undefined;
  /** This launch already opened the page (or the first-board path did). */
  shownThisLaunch: boolean;
  /** This launch showed the first-board picker; new accounts get the page from there instead. */
  firstBoardPickerShown: boolean;
  /** No usable connection: the page never shows offline. */
  offline: boolean;
  /** The server answered null for this account lately (`isLogbookOfferReadSnoozed`): no read. */
  offerReadSnoozed: boolean;
  /** A tab is the top screen, so nothing else is open. */
  onTabs: boolean;
  /**
   * Another screen took over earlier in this launch (the QA brief, the send
   * recovery note, the MoonBoard invite, anything the climber opened). One
   * prompt per launch, so the page waits for the next one.
   */
  otherScreenThisLaunch: boolean;
  /** The app opened through a link; `undefined` while it is read. */
  launchedByDeepLink: boolean | undefined;
  /** The first-run walkthrough is done; `undefined` while it is read. */
  onboardingSeen: boolean | undefined;
  /** `undefined` while it is read; `null` when there is none or it could not be read. */
  offer: LogbookOfferGateOffer | null | undefined;
};

/**
 * `wait`: not yet, ask again when something changes.
 * `none`: not this launch.
 * `show`: open the page.
 */
export type LogbookOfferGateDecision = 'wait' | 'none' | 'show';

export function decideLogbookOffer(input: LogbookOfferGateInput): LogbookOfferGateDecision {
  if (!input.enabled || !input.signedIn) {
    return 'none';
  }
  if (!input.ready || input.userId === undefined) {
    return 'wait';
  }
  if (input.shownThisLaunch || input.firstBoardPickerShown) {
    return 'none';
  }
  if (input.otherScreenThisLaunch) {
    return 'none';
  }
  // Still finding its first screen (the index route on a cold start).
  if (!input.onTabs) {
    return 'wait';
  }
  if (input.offline || input.offerReadSnoozed) {
    return 'none';
  }
  if (input.launchedByDeepLink === undefined || input.onboardingSeen === undefined) {
    return 'wait';
  }
  if (input.launchedByDeepLink || !input.onboardingSeen) {
    return 'none';
  }
  if (input.offer === undefined) {
    return 'wait';
  }
  // Fails closed: an offer we could not read is no offer, and the next launch asks again.
  if (input.offer === null || !isLogbookImportBrand(input.offer.boardType)) {
    return 'none';
  }
  return 'show';
}

/**
 * Whether showing this offer stands in for the MoonBoard invite for good:
 * the page then offers the MoonBoard copy itself, so the invite is recorded as
 * seen rather than queued behind it.
 */
export function logbookOfferReplacesMoonBoardInvite(offer: LogbookOfferGateOffer): boolean {
  return offer.boardType === 'moonboard';
}

/** A route's first path segment counts as another screen when it is set and is not the tabs. */
export function isOtherLaunchScreen(topSegment: string | undefined): boolean {
  return topSegment !== undefined && topSegment !== '(tabs)';
}

// The offer read can cost the server a full scan of a climber's ticks, and a
// climber who does not qualify rarely starts to within a week. So a null
// answer quiets the read for that account for 7 days. A failed read is not an
// answer: it only skips this launch.

/** How long a null answer quiets the read. */
export const LOGBOOK_OFFER_NONE_SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

/** "No offer for this account before `until`" (epoch ms). */
export type LogbookOfferNoneStamp = { userId: string; until: number };

/** What the last read came back with. */
export type LogbookOfferReadOutcome = 'offer' | 'none' | 'failed';

/**
 * Whether the read is skipped for this account now. Another account's stamp
 * never counts, and neither does one ending more than a week from now: it was
 * written while the phone's clock ran ahead, and trusting it would quiet the
 * read until the clock caught up again.
 */
export function isLogbookOfferReadSnoozed(stamp: LogbookOfferNoneStamp | null, userId: string, now: number): boolean {
  if (stamp === null || stamp.userId !== userId || !Number.isFinite(stamp.until)) {
    return false;
  }
  return now < stamp.until && stamp.until - now <= LOGBOOK_OFFER_NONE_SNOOZE_MS;
}

/** The stamp to keep after a read. */
export function stampAfterLogbookOfferRead(
  outcome: LogbookOfferReadOutcome,
  userId: string,
  now: number,
  current: LogbookOfferNoneStamp | null,
): LogbookOfferNoneStamp | null {
  switch (outcome) {
    case 'none':
      return { userId, until: now + LOGBOOK_OFFER_NONE_SNOOZE_MS };
    case 'offer':
      return null;
    case 'failed':
      // Network errors are not cached; an existing stamp for this account stands.
      return current !== null && current.userId === userId ? current : null;
  }
}

/** The stamp once the signed-in account is known: gone after sign-out or an account switch. */
export function stampForAccount(
  stamp: LogbookOfferNoneStamp | null,
  userId: string | null,
): LogbookOfferNoneStamp | null {
  if (stamp === null || userId === null || stamp.userId !== userId) {
    return null;
  }
  return stamp;
}
