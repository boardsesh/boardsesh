import { useCallback, useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useNavigation, useNavigationContainerRef } from 'expo-router';
import { forgetWayBack, takeWayBack } from '../../lib/climb-videos/way-back';
import { pageInFront } from '../../lib/page-in-front';
import { PLAYER_DISMISS_CEILING_MS } from '../../lib/player-dismiss-timing';
import { isAnySheetVisible } from '../../lib/sheet-visibility-store';
import { useBluetoothWriteActivityStore } from '../../providers/bluetooth-write-activity';

/** Away from the app for longer than this, and they no longer expect the video. */
export const LONGEST_AWAY_MS = 5 * 60_000;
/** The timer that opens the video can't be later than this, unless the phone put the app to sleep meanwhile. */
const LATEST_MS = 2_000;

/**
 * For `/play`. Opens the video again that this climb was opened from, once they close the drawer and did nothing
 * else in it. Swiping to other climbs is still looking around. What does end it, for good:
 * - queueing, lighting or logging a climb, which say so themselves (`forgetWayBack`), and anything that goes to a
 *   board over Bluetooth meanwhile
 * - another climb that is opened in this drawer, because that open comes without `token`
 * - another page, over the drawer or after it, and a sheet that they opened since
 * - minutes in another app, or another account
 *
 * Give the answer to `usePlaySwipeDismiss`, which knows a close from a page that opens after it.
 */
export function useWayBackToVideo(token: string | undefined): (isClosed: boolean) => void {
  const navigation = useNavigation();
  const container = useNavigationContainerRef();
  const writes = useBluetoothWriteActivityStore();
  const shown = useRef(token);
  shown.current = token;
  /** The page under the drawer when they closed it. */
  const closedOver = useRef<string | null>(null);
  const readPage = useRef((_below: number): string | null => null);
  readPage.current = (below) => (container.isReady() ? pageInFront(container.getRootState(), below) : null);

  useEffect(() => {
    if (token === undefined) {
      return;
    }
    return navigation.addListener('blur', () => {
      if (closedOver.current === null) {
        forgetWayBack(token);
      }
    });
  }, [token, navigation]);
  useEffect(() => {
    if (token === undefined) {
      return;
    }
    return writes?.subscribe(() => {
      if (writes.getSnapshot()) {
        forgetWayBack(token);
      }
    });
  }, [token, writes]);
  useEffect(() => {
    if (token === undefined) {
      return;
    }
    let leftAt: number | null = null;
    const appState = AppState.addEventListener('change', (next) => {
      if (next === 'background') {
        leftAt ??= Date.now();
      } else if (next === 'active' && leftAt !== null) {
        if (Date.now() - leftAt > LONGEST_AWAY_MS) {
          forgetWayBack(token);
        }
        leftAt = null;
      }
    });
    return () => appState.remove();
  }, [token]);

  useEffect(() => {
    if (token === undefined) {
      return;
    }
    return () => {
      const under = closedOver.current;
      // Another climb took over, or the drawer went without them closing it.
      if (under === null || shown.current !== token) {
        forgetWayBack(token);
        return;
      }
      // The drawer is still on its way out, and iOS doesn't open anything over it. They can already tap what was
      // under it, so where that took them comes first.
      const closedAt = Date.now();
      setTimeout(() => {
        const open = takeWayBack(token);
        const isStillThere = readPage.current(0) === under && !isAnySheetVisible();
        if (open && isStillThere && Date.now() - closedAt < LATEST_MS) {
          open();
        }
      }, PLAYER_DISMISS_CEILING_MS);
    };
  }, [token]);

  return useCallback((isClosed: boolean) => {
    closedOver.current = isClosed ? readPage.current(1) : null;
  }, []);
}
