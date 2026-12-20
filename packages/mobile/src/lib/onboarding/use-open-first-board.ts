// How the launch gate opens a new account's first run. With "Bring your
// logbook" on it asks the server whether it has the offer first, and opens the
// logbook step when there is one; the step continues to the board picker.
// Without an offer, offline, on a timeout or an error, the picker opens as it
// always has: the pick is never blocked on this read.
//
// Two halves, so the gate can re-check the route and count the showing between
// them: a read that resolves where to go, and an opener that goes there. A run
// that ends during the read never reaches the opener, so it keeps nothing.
//
// The read is loaded only when asked, like the old first-board offer, so the
// launch gate does not pull the GraphQL client in with it.
import { useCallback, useRef } from 'react';
import { router } from 'expo-router';
import { onlineManager } from '@tanstack/react-query';
import { useAuth } from '../../providers/auth-provider';
import { FIRST_BOARD_PICKER_HREF } from '../boards/first-board-mode';
import { reportError } from '../error-reporting';
import { useLogbookImportOnboardingEnabled } from '../logbook-import/logbook-import-flag';
import { FIRST_BOARD_OFFER_TIMEOUT_MS, withOfferDeadline } from '../logbook-import/logbook-offer-deadline';
import { noteLogbookOfferOpened, stashFirstBoardLogbookOffer } from '../logbook-import/logbook-offer-session';
import { decideFirstRunEntry, FIRST_RUN_LOGBOOK_HREF } from './logbook-before-pick';

/** Where the first run opens, and whether the server had the offer (kept for the logbook step). */
export type FirstRunOpening = { entry: 'logbook' | 'picker'; offered: boolean };

/**
 * Returns a stable read. Reads the flag and the session at call time, so the
 * gate's once-per-account effect does not re-run when either changes. Never
 * rejects: any failure answers the picker.
 */
export function useResolveFirstBoard(): () => Promise<FirstRunOpening> {
  const { isAuthenticated } = useAuth();
  const enabled = useLogbookImportOnboardingEnabled();
  const latest = useRef({ isAuthenticated, enabled });
  latest.current = { isAuthenticated, enabled };

  return useCallback(async () => {
    const { isAuthenticated: signedIn, enabled: flagOn } = latest.current;
    const offline = !onlineManager.isOnline();
    // Only read when the answer could matter: flag off, signed out or offline
    // goes straight to the picker without a request.
    const load = async () => {
      const { fetchFirstBoardLogbookOffer } = await import('../logbook-import/use-logbook-offer');
      return fetchFirstBoardLogbookOffer();
    };
    const offered =
      flagOn && signedIn && !offline ? await withOfferDeadline(load(), FIRST_BOARD_OFFER_TIMEOUT_MS, false) : false;
    return { entry: decideFirstRunEntry({ enabled: flagOn, signedIn, offline, offered }), offered };
  }, []);
}

/** Opens what `useResolveFirstBoard` answered. Never throws: a push that fails is reported. */
export function openFirstRun(opening: FirstRunOpening): void {
  // Kept from the answer inside the deadline, so a late one cannot open the page.
  stashFirstBoardLogbookOffer(opening.offered);
  try {
    if (opening.entry === 'logbook') {
      // The page reads the stashed answer and records SHOWN on its first paint.
      noteLogbookOfferOpened();
      router.push(FIRST_RUN_LOGBOOK_HREF);
      return;
    }
    router.push(FIRST_BOARD_PICKER_HREF);
  } catch (error: unknown) {
    reportError(error);
  }
}
