import { useCallback, useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useNavigation, useNavigationContainerRef } from 'expo-router';
import { videoKeyUnderPlayer, videosUnderPlayer } from '../../lib/climb-videos/drawer-over-video';
import { forgetVideoToOpen, forgetWayBack, isWayBackKept, takeWayBack } from '../../lib/climb-videos/way-back';
import { pageInFront } from '../../lib/page-in-front';
import { PLAYER_DISMISS_CEILING_MS } from '../../lib/player-dismiss-timing';
import { isAnySheetVisible } from '../../lib/sheet-visibility-store';
import { useBluetoothWriteActivityStore } from '../../providers/bluetooth-write-activity';

/** Away from the app for longer than this, and they no longer expect the video. */
export const LONGEST_AWAY_MS = 5 * 60_000;
/** The timer that opens the video can't be later than this, unless the phone put the app to sleep meanwhile. */
const LATEST_MS = 2_000;

export type WayBackToVideo = {
  /** For `usePlaySwipeDismiss`, which knows a close from a page that opens after it. */
  onLeaving: (isClosed: boolean) => void;
  /** How many routes a close takes: the drawer, and the videos under it once the way back to them is gone. */
  closes: () => number;
  /** How many routes go before a page opens: the drawer, and every video under it, which would cover that page. */
  leaves: () => number;
  /** The videos right under the drawer now. */
  videosUnder: () => number;
  /** The key of the video right under the drawer, when it is the only one. */
  videoUnder: () => string | null;
  /** The next close takes only the drawer: the video under it was chosen just now, after whatever ended the way back. */
  keepVideoOnClose: () => void;
};

/**
 * For `/play`. Back to the video that this climb was opened from, once they close the drawer and did nothing
 * else in it: the video opens again, or the drawer lay over it and only has to go. Swiping to other climbs is still
 * looking. What ends it, for good:
 * - queueing, lighting or logging a climb, which say so themselves (`forgetWayBack`), and anything that goes to a
 *   board over Bluetooth meanwhile; another account
 * - for a video that has to open again, also: another climb that is opened in this drawer (that open comes without
 *   `token`), another page over the drawer or after it, a sheet that they opened since, minutes in another app
 *
 * A video under the drawer never went, so only the first kind takes it along when the drawer closes, and they land
 * on the app and not back on a video. A way out to a page always takes it.
 */
export function useWayBackToVideo(token: string | undefined): WayBackToVideo {
  const navigation = useNavigation();
  const container = useNavigationContainerRef();
  const writes = useBluetoothWriteActivityStore();
  const shown = useRef(token);
  shown.current = token;
  /** The last way back this drawer had. Another climb opened in it later doesn't bring that one back. */
  const had = useRef(token);
  had.current = token ?? had.current;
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
        forgetVideoToOpen(token);
      }
    });
  }, [token, navigation]);
  // Also after another climb was opened in the drawer: a video still under it goes once that one is on the wall.
  const lastToken = had.current;
  useEffect(() => {
    if (lastToken === undefined) {
      return;
    }
    return writes?.subscribe(() => {
      if (writes.getSnapshot()) {
        forgetWayBack(lastToken);
      }
    });
  }, [lastToken, writes]);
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
          forgetVideoToOpen(token);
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
      // Another climb took over. A video under the drawer is still there for when they close it.
      if (shown.current !== token) {
        forgetVideoToOpen(token);
        return;
      }
      // The drawer went without them closing it.
      if (under === null) {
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

  /** A new video under the drawer, for the close that comes next. */
  const isVideoNew = useRef(false);
  const onLeaving = useCallback((isClosed: boolean) => {
    closedOver.current = isClosed ? readPage.current(1) : null;
    // It stays after all, or goes for a page, which takes the videos anyway.
    if (!isClosed) {
      isVideoNew.current = false;
    }
  }, []);
  const videosUnder = useCallback(
    () => (container.isReady() ? videosUnderPlayer(container.getRootState()) : 0),
    [container],
  );
  const videoUnder = useCallback(
    () => (container.isReady() ? videoKeyUnderPlayer(container.getRootState()) : null),
    [container],
  );
  const keepVideoOnClose = useCallback(() => {
    isVideoNew.current = true;
  }, []);
  const closes = useCallback(() => {
    const opened = had.current;
    const isNew = isVideoNew.current;
    isVideoNew.current = false;
    return !isNew && opened !== undefined && !isWayBackKept(opened) ? 1 + videosUnder() : 1;
  }, [videosUnder]);
  const leaves = useCallback(() => 1 + videosUnder(), [videosUnder]);
  return { onLeaving, closes, leaves, videosUnder, videoUnder, keepVideoOnClose };
}
