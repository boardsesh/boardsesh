// The first-board path's half of "bring your logbook": after a new account
// picks its first board, the offer page takes the old link step's place.
//
// Kept apart from use-logbook-offer.ts, and loading it only when asked, so
// every board picker that binds through useActivateBoard does not pull the
// GraphQL client in with it.
import { useCallback } from 'react';
import { onlineManager } from '@tanstack/react-query';
import { useAuth } from '../../providers/auth-provider';
import { isLogbookImportBrand } from './logbook-import-model';
import { useLogbookImportOnboardingEnabled } from './logbook-import-flag';
import { noteLogbookOfferOpened } from './logbook-offer-session';

/** How long the first-board path waits for the offer before going on to Climbs. */
const FIRST_BOARD_OFFER_TIMEOUT_MS = 4000;

function withTimeout<Value>(promise: Promise<Value>, timeoutMs: number, fallback: Value): Promise<Value> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

/**
 * Whether to open the offer page instead of today's link step. Null with the
 * flag off, signed out or outside the first pick, so the caller never waits
 * and the pick runs exactly as before. The function resolves false offline, on
 * any failure and after a few seconds, so the pick always lands somewhere. A
 * true answer has already marked the page opened for this launch.
 */
export function useFirstBoardLogbookOffer(fromOnboarding: boolean): ((boardType: string) => Promise<boolean>) | null {
  const { isAuthenticated } = useAuth();
  const flagEnabled = useLogbookImportOnboardingEnabled();
  const enabled = fromOnboarding && isAuthenticated && flagEnabled;
  const offer = useCallback(async (boardType: string) => {
    if (!onlineManager.isOnline()) {
      return false;
    }
    const load = async () => {
      const { loadLogbookImportOffer } = await import('./use-logbook-offer');
      return loadLogbookImportOffer(boardType);
    };
    const loaded = await withTimeout(load(), FIRST_BOARD_OFFER_TIMEOUT_MS, null);
    if (loaded === null || !isLogbookImportBrand(loaded.boardType)) {
      return false;
    }
    noteLogbookOfferOpened();
    return true;
  }, []);
  return enabled ? offer : null;
}
