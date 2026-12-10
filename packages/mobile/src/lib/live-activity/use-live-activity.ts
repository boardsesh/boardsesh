import { boardSupportsMirroring } from '@boardsesh/board-config';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import type { ClimbQueueItem } from '@boardsesh/queue';
import { parseSetIds, toBoardName } from '@boardsesh/board-config';
import { toFlatFrames } from '@boardsesh/board-constants/hold-states';
import type { BoardConnection } from '../../components/play-drawer/lightbulb-control';
import type { LiveActivityBoardRenderMode } from '../../../modules/live-activity/src/index';
import { getAuthToken } from '../auth-store';
import { decodeFileUri } from '../file-uri';
import { BACKEND_URL } from '../env';
import { startLiveActivitySession, endLiveActivitySession, isLiveActivityAvailable } from './live-activity-plugin';
import { useSessionPresenceUpdates } from './use-session-presence-updates';

type BoardConfig = {
  boardName: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
};

type AndroidNotificationStrings = {
  channelName: string;
  channelDescription: string;
  contentTitleFallback: string;
  previousLabel: string;
  nextLabel: string;
  mirrorLabel?: string;
  unmirrorLabel?: string;
  relightLabel: string;
  reconnectLabel: string;
  connectingLabel?: string;
  onWallTemplate: string;
  /** The header line while driving the wall (2.7), timed or open-ended. */
  lightDrivingLabel?: string;
  /** The lit bulb's label while this phone drives: a tap stops driving. */
  stopDrivingLabel?: string;
};

export type UseLiveActivityResult = {
  /**
   * How many times the Live Activity / session notification has started in
   * this mount. Rest-timer sync keys off it: native clears the rest snapshot
   * when a session ends, so every start must re-send it.
   */
  activityStartCount: number;
};

type UseLiveActivityOptions = {
  queueSequence?: number;
  queue: ClimbQueueItem[];
  currentClimbQueueItem: ClimbQueueItem | null;
  board: BoardConfig | null;
  sessionId: string | null;
  isSessionActive: boolean;
  widgetNavigationAllowed: boolean;
  isPartySession: boolean;
  /** Board-connection ownership; drives the widget bulb + Previous/Next visibility. */
  boardConnection: BoardConnection;
  /** Display name of the peer holding the board (heldByPeer only). */
  holderDisplayName?: string | null;
  /**
   * Android notification only: no remembered board, so the outline bulb opens
   * the app rather than reconnecting in the background (#7087).
   */
  bulbOpensApp?: boolean;
  /** Android notification only: a connect is running; the outline bulb says so (#7087). */
  boardConnecting?: boolean;
  /**
   * iOS only: changes when native forgets the board it kept for the Live
   * Activity bulb. The card reads that pairing only when it redraws, so a
   * change pushes one full update. Never forwarded to native.
   */
  nativePairingRevision?: number;
  /**
   * The climber's saved board look, for the iOS server-rendered thumbnail.
   * Sent on start AND on every update so a settings change reaches a running
   * activity (the session is never restarted for it). Android ignores it —
   * its notification thumbnail is rendered on-device in the climber's look.
   */
  renderMode: LiveActivityBoardRenderMode;
  /** Localized strings for the Android foreground-service notification (ignored on iOS). */
  androidNotification?: AndroidNotificationStrings;
  /** Android-only on-device thumbnail (BoardRenderer overlay + bundled backgrounds). */
  androidThumbnailOverlayPath?: string | null;
  /** Reload identity for same-path regenerated overlays. Never forwarded to native. */
  androidThumbnailOverlayLoadKey?: string | null;
  /** Revalidate the generated file immediately before each native notification push. */
  validateAndroidThumbnailOverlay?: (path: string | null, loadKey: string | null) => string | null;
  androidThumbnailBackgroundPaths?: string[];
  /** Android lock screen card payload (#7327); undefined keeps the classic card. */
  androidBokehJson?: string;
};

// Both iOS (ActivityKit) and Android (foreground service) back the session-
// presence surface; everything else short-circuits at the plugin layer.
const supportsSessionPresence = Platform.OS === 'ios' || Platform.OS === 'android';

// Retry budget for a failed native start (transient ActivityKit rejections).
// Attempt n waits n × START_RETRY_DELAY_MS; the budget resets on a successful
// start or a deactivation.
const MAX_START_RETRIES = 2;
const START_RETRY_DELAY_MS = 4000;

function getGraphqlHttpUrl(): string {
  return `${BACKEND_URL.replace(/\/+$/, '')}/graphql`;
}

function getGraphqlWsUrl(): string {
  return BACKEND_URL.replace(/^http(s?):\/\//, 'ws$1://').replace(/\/+$/, '') + '/graphql';
}

// Resolve the bundled board-background webp file path(s) for a board config so
// the iOS widget can composite them behind the server's holds-only overlay
// (the no-network-board-art rule — board photos ship in the bundle, never
// fetched). iOS-only: Android's foreground service has no board thumbnail.
// Resolving BEFORE startSession means the paths are staged ahead of the first
// thumbnail pre-fetch, so the initial composite already carries the board photo.
// Never rejects: a missing/partial bundle yields fewer (or zero) layers and the
// widget falls back to overlay-only.
async function resolveBoardBackgroundPaths(board: BoardConfig): Promise<string[]> {
  if (Platform.OS !== 'ios') {
    return [];
  }
  // Validate the loose board string against the BoardName union instead of an
  // unchecked cast — an unknown board (or empty config) skips compositing and
  // the widget falls back to the holds-only overlay.
  const boardName = toBoardName(board.boardName);
  if (!boardName) {
    return [];
  }
  const setIds = parseSetIds(board.setIds);
  try {
    // Imported lazily so module load doesn't pull in expo-asset + the bundled
    // board-art manifest (which require()s every board background) until a Live
    // Activity actually starts on iOS — and so non-iOS / test environments
    // without the native asset bridge never evaluate it.
    const { ensureBackgroundsCached } = await import('../background-image-cache');
    const result = await ensureBackgroundsCached({
      boardName,
      layoutId: board.layoutId,
      sizeId: board.sizeId,
      setIds,
      variant: 'thumb',
    });
    const paths = result?.paths ?? [];
    if (paths.length === 0) {
      // Pairs with the native "no board-background paths staged" log: if this
      // fires, the board photo is missing because resolution came back empty
      // (board not bundled / manifest miss), not because native couldn't read it.
      // eslint-disable-next-line no-console
      console.warn(
        `[LiveActivity] no bundled backgrounds for ${boardName}/${board.layoutId}/${board.sizeId}/${board.setIds} ` +
          `(missing ${result?.missingCount ?? 'n/a'})`,
      );
    }
    return paths;
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn('[LiveActivity] board-background resolution threw:', error instanceof Error ? error.message : error);
    return [];
  }
}

// React Native port of `packages/web/app/lib/live-activity/use-live-activity.ts`.
//
// Lifecycle: starts a session presence when (iOS or Android) + (session active)
// + (board selected) + (queue has content) + (the native surface is available —
// Live Activities authorized on iOS; always true on Android, where the
// foreground service runs regardless of POST_NOTIFICATIONS and notification
// visibility is the OS's separate concern).
// Pushes initial state, then watches the serialized queue (full update) and
// current climb (lightweight update). On iOS this drives ActivityKit; on Android
// it drives the foreground service + ongoing notification (the SessionPresence
// module). The plugin layer selects the platform module behind one API.
//
// On Expo Go / preview builds without the native module, every call short-
// circuits at the plugin layer (the selected module is null), so this hook is
// safe to mount unconditionally.
export function useLiveActivity({
  queueSequence,
  queue,
  currentClimbQueueItem,
  board,
  sessionId,
  isSessionActive,
  widgetNavigationAllowed,
  isPartySession,
  boardConnection,
  holderDisplayName,
  bulbOpensApp = false,
  boardConnecting = false,
  nativePairingRevision = 0,
  renderMode,
  androidNotification,
  androidThumbnailOverlayPath,
  androidThumbnailOverlayLoadKey,
  validateAndroidThumbnailOverlay,
  androidThumbnailBackgroundPaths,
  androidBokehJson,
}: UseLiveActivityOptions): UseLiveActivityResult {
  const isActiveRef = useRef(false);
  // Bumped after every successful start, so state that native drops between
  // sessions (the rest timer, #6513) knows to send itself again.
  const [activityStartCount, setActivityStartCount] = useState(0);
  const generationRef = useRef(0);
  const [available, setAvailable] = useState<boolean | null>(null);
  // The token is stored WITH the sessionId it was loaded for. Deriving
  // authTokenLoaded from that pairing (instead of a boolean that latched true
  // on the first load and never reset) closes a race: when sessionId changes,
  // shouldBeActive stays false until SecureStore answers for the NEW session,
  // so startSession can no longer ship the previous session's token — which
  // silently killed push-token registration for the whole session (native
  // retries all bail on "no auth token in keychain", and no later update
  // carries the token). It also forces an end/restart when sessionId swaps
  // directly A→B, rebinding the native WebSocket and push registration.
  const [loadedAuthToken, setLoadedAuthToken] = useState<{ forSessionId: string | null; token: string | null } | null>(
    null,
  );
  const authTokenLoaded = loadedAuthToken !== null && loadedAuthToken.forSessionId === sessionId;

  // Keep refs for values the start callback needs without triggering restarts
  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;
  const authTokenRef = useRef<string | null>(null);
  authTokenRef.current = authTokenLoaded ? loadedAuthToken.token : null;
  const androidNotificationRef = useRef(androidNotification);
  androidNotificationRef.current = androidNotification;
  const widgetNavigationAllowedRef = useRef(widgetNavigationAllowed);
  widgetNavigationAllowedRef.current = widgetNavigationAllowed;
  const isPartySessionRef = useRef(isPartySession);
  isPartySessionRef.current = isPartySession;
  const boardConnectionRef = useRef(boardConnection);
  boardConnectionRef.current = boardConnection;
  const holderDisplayNameRef = useRef(holderDisplayName);
  holderDisplayNameRef.current = holderDisplayName;
  const bulbOpensAppRef = useRef(bulbOpensApp);
  bulbOpensAppRef.current = bulbOpensApp;
  const boardConnectingRef = useRef(boardConnecting);
  boardConnectingRef.current = boardConnecting;
  const renderModeRef = useRef(renderMode);
  renderModeRef.current = renderMode;
  const overlayPathRef = useRef(androidThumbnailOverlayPath);
  overlayPathRef.current = androidThumbnailOverlayPath;
  const overlayLoadKeyRef = useRef(androidThumbnailOverlayLoadKey);
  overlayLoadKeyRef.current = androidThumbnailOverlayLoadKey;
  const overlayValidatorRef = useRef(validateAndroidThumbnailOverlay);
  overlayValidatorRef.current = validateAndroidThumbnailOverlay;
  const backgroundPathsRef = useRef(androidThumbnailBackgroundPaths);
  backgroundPathsRef.current = androidThumbnailBackgroundPaths;
  const androidBokehJsonRef = useRef(androidBokehJson);
  androidBokehJsonRef.current = androidBokehJson;
  const queueSequenceRef = useRef(queueSequence);
  queueSequenceRef.current = queueSequence;
  const queueRef = useRef(queue);
  queueRef.current = queue;
  const currentClimbRef = useRef(currentClimbQueueItem);
  currentClimbRef.current = currentClimbQueueItem;
  const { sendUpdate, cancelUpdateRetry } = useSessionPresenceUpdates({
    isActiveRef,
    generationRef,
    sessionIdRef,
    currentClimbRef,
    queueRef,
  });
  // Both thumbnail inputs leave here as plain paths, never percent-encoded URIs:
  // the notification service strips `file://` and opens the rest with
  // BitmapFactory.decodeFile, so a `%2C` in a set-ids segment names a file that
  // doesn't exist and the artwork slot stays black (#7026). Decoded AFTER the
  // validator, which compares the hook's own URI string.
  const getCurrentAndroidOverlayPath = useCallback(() => {
    const path = overlayPathRef.current ?? null;
    const validator = overlayValidatorRef.current;
    const validatedPath = validator ? validator(path, overlayLoadKeyRef.current ?? null) : path;
    return validatedPath ? decodeFileUri(validatedPath) : validatedPath;
  }, []);
  const getCurrentAndroidBackgroundPaths = useCallback(() => backgroundPathsRef.current?.map(decodeFileUri), []);

  // Memoize queue serialization so it only recomputes when the queue array
  // changes, not on every currentClimbQueueItem navigation.
  //
  // Frames are flattened to the route's union here, not shipped raw (#4634).
  // This snapshot is what the native side writes to the wall for lock-screen
  // Prev/Next and the reconnect re-light, and Swift's `parseFrames`
  // (BoardBleEncoding.swift) is the same naive `split("p")`/`split("r")` the JS
  // packet builders use: handed a raw multi-frame string it lights holds a later
  // frame turned off and drops the hold before every frame boundary. The JS send
  // path collapses to the union at its choke point, so without this the SAME
  // climb on the SAME wall would show the union when selected in-app and a
  // garble when reached from the lock screen — and the JS dedup would then
  // confirm over a wall it never wrote. Swift parses a flat string byte-
  // correctly, and its `mirroredFrames` stops dropping pairs too.
  //
  // A route that collapses to nothing keeps its raw string: native's own
  // zero-encoded refusal is the right handler for that, and shipping `''` would
  // read as a deliberate clear-all.
  // Validated against the BoardName union rather than cast — an unknown board has
  // no code table, so `toFlatFrames` would drop every hold and the fallback below
  // would silently ship the raw route string that this exists to avoid. Better to
  // be explicit that an unrecognised board keeps its frames untouched.
  const boardNameForFrames = toBoardName(board?.boardName);
  const serializedQueue = useMemo(
    () =>
      queue.map((q) => {
        const flatFrames = boardNameForFrames ? toFlatFrames(q.climb.frames, boardNameForFrames) : q.climb.frames;
        return {
          uuid: q.uuid,
          climbUuid: q.climb.uuid,
          climbName: q.climb.name,
          difficulty: q.climb.difficulty,
          angle: q.climb.angle,
          // Falls back to the raw string when the route collapses to nothing.
          // Note the deliberate asymmetry with the JS send path, which refuses
          // outright with `incompatible_climb`: there we own the write and can
          // surface an alert, whereas here we are only filling a snapshot, and
          // shipping `''` would read to native as a deliberate clear-all. The raw
          // string lets native's own zero-encoded refusal handle it instead.
          frames: flatFrames || q.climb.frames,
          setterUsername: q.climb.setter_username,
          mirrored: q.climb.mirrored === true,
        };
      }),
    [queue, boardNameForFrames],
  );
  const serializedQueueRef = useRef(serializedQueue);
  serializedQueueRef.current = serializedQueue;

  // Stabilize board by value so reference changes don't restart the session
  const boardKey = board ? `${board.boardName}:${board.layoutId}:${board.sizeId}:${board.setIds}` : null;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally keyed by boardKey for value-based stability
  const stableBoard = useMemo(() => board, [boardKey]);

  // Check availability once on mount.
  useEffect(() => {
    if (!supportsSessionPresence) {
      return;
    }
    let cancelled = false;
    void isLiveActivityAvailable().then((result) => {
      if (!cancelled) {
        setAvailable(result);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // (Re)load the auth token for the current sessionId (cheap — SecureStore
  // read). The result is paired with the sessionId it answers for; see
  // loadedAuthToken above.
  useEffect(() => {
    if (!supportsSessionPresence) {
      return;
    }
    let cancelled = false;
    void getAuthToken().then((token) => {
      if (cancelled) {
        return;
      }
      setLoadedAuthToken({ forSessionId: sessionId, token });
    });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  // Start/end session — reacts to session activation, content presence, and
  // board config. Does NOT restart when the current climb changes.
  const hasContent = queue.length > 0 || currentClimbQueueItem !== null;
  const shouldBeActive = isSessionActive && hasContent && stableBoard !== null && available === true && authTokenLoaded;

  // ActivityKit start failures include transient ones (a stale activity still
  // counting against the per-app limit, momentary throttling). Without a
  // retry, one failure killed the widget for the whole session — the effect's
  // deps never change again, so it only recovered on a full deactivate/
  // reactivate. Bounded: the nonce re-fires the start effect, the counter
  // stops after MAX_START_RETRIES, and both reset on success or deactivation.
  const [startRetryNonce, setStartRetryNonce] = useState(0);
  const startFailureCountRef = useRef(0);
  const startRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearStartRetry = () => {
    if (startRetryTimerRef.current !== null) {
      clearTimeout(startRetryTimerRef.current);
      startRetryTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (!supportsSessionPresence || available !== true) {
      return;
    }

    if (shouldBeActive && !isActiveRef.current && stableBoard) {
      isActiveRef.current = true;
      const startGeneration = ++generationRef.current;

      void resolveBoardBackgroundPaths(stableBoard)
        .then((boardBackgroundPaths) => {
          // A teardown or board/session change during background resolution
          // supersedes this start — bail before requesting the activity so we
          // don't leave a dangling one the cleanup already tried to end.
          if (!isActiveRef.current || generationRef.current !== startGeneration) {
            return undefined;
          }
          return startLiveActivitySession({
            sessionId: sessionIdRef.current ?? `local-${Date.now()}`,
            serverUrl: BACKEND_URL,
            wsUrl: getGraphqlWsUrl(),
            graphqlUrl: getGraphqlHttpUrl(),
            authToken: authTokenRef.current ?? undefined,
            boardName: stableBoard.boardName,
            layoutId: stableBoard.layoutId,
            sizeId: stableBoard.sizeId,
            setIds: stableBoard.setIds,
            supportsMirroring: boardSupportsMirroring(stableBoard.boardName, stableBoard.layoutId),
            widgetNavigationAllowed: widgetNavigationAllowedRef.current,
            isPartySession: isPartySessionRef.current,
            boardConnection: boardConnectionRef.current,
            holderDisplayName: holderDisplayNameRef.current,
            renderMode: renderModeRef.current,
            boardBackgroundPaths,
            androidNotification: androidNotificationRef.current,
          });
        })
        .then(() => {
          if (!isActiveRef.current || generationRef.current !== startGeneration) {
            return;
          }
          startFailureCountRef.current = 0;
          setActivityStartCount((count) => count + 1);
          // Send an initial update so the widget doesn't stay on "Loading...".
          const q = queueRef.current;
          const displayItem = currentClimbRef.current ?? (q.length > 0 ? q[0] : null);
          if (!displayItem) {
            return;
          }
          const idx = q.findIndex((item) => item.uuid === displayItem.uuid);
          if (idx === -1) {
            return;
          }
          sendUpdate({
            method: 'full',
            options: {
              climbName: displayItem.climb.name,
              climbDifficulty: displayItem.climb.difficulty,
              angle: displayItem.climb.angle,
              currentIndex: idx,
              totalClimbs: q.length,
              hasNext: idx < q.length - 1,
              hasPrevious: idx > 0,
              climbUuid: displayItem.climb.uuid,
              sessionId: sessionIdRef.current ?? undefined,
              queueSequence: queueSequenceRef.current,
              queueItemUuid: displayItem.uuid,
              mirrored: displayItem.climb.mirrored === true,
              queue: serializedQueueRef.current,
              supportsMirroring: boardSupportsMirroring(stableBoard.boardName, stableBoard.layoutId),
              widgetNavigationAllowed: widgetNavigationAllowedRef.current,
              isPartySession: isPartySessionRef.current,
              boardConnection: boardConnectionRef.current,
              holderDisplayName: holderDisplayNameRef.current,
              bulbOpensApp: bulbOpensAppRef.current,
              boardConnecting: boardConnectingRef.current,
              renderMode: renderModeRef.current,
              androidThumbnailOverlayPath: getCurrentAndroidOverlayPath(),
              androidThumbnailBackgroundPaths: getCurrentAndroidBackgroundPaths(),
              androidBokehJson: androidBokehJsonRef.current,
            },
          });
        })
        .catch((error) => {
          // A newer start superseded this one — its own .then/.catch owns the
          // state, so stay silent.
          if (generationRef.current !== startGeneration) {
            return;
          }
          // Log first so a real start failure is never swallowed, even if the
          // session was torn down (isActiveRef false) while the start was in
          // flight — only the state reset below is conditional on still being active.
          console.warn('[LiveActivity] startSession failed:', error);
          if (!isActiveRef.current) {
            return;
          }
          isActiveRef.current = false;
          // Native startSession connects the WebSocket and writes the shared
          // keychain/App-Group state BEFORE the Activity.request that threw, so
          // tear those down here — JS otherwise believes nothing is active and
          // never reaches the teardown paths. endSession is idempotent.
          void endLiveActivitySession();
          startFailureCountRef.current += 1;
          if (startFailureCountRef.current <= MAX_START_RETRIES) {
            const attempt = startFailureCountRef.current;
            startRetryTimerRef.current = setTimeout(() => {
              startRetryTimerRef.current = null;
              setStartRetryNonce((nonce) => nonce + 1);
            }, START_RETRY_DELAY_MS * attempt);
          }
        });
    } else if (!shouldBeActive && isActiveRef.current) {
      void endLiveActivitySession();
      isActiveRef.current = false;
    }

    if (!shouldBeActive) {
      // Deactivation abandons any scheduled retry and resets the budget for
      // the next activation.
      clearStartRetry();
      startFailureCountRef.current = 0;
    }

    return () => {
      cancelUpdateRetry();
      clearStartRetry();
      if (isActiveRef.current) {
        void endLiveActivitySession();
        isActiveRef.current = false;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- startRetryNonce re-fires the start after a failed attempt
  }, [shouldBeActive, stableBoard, available, startRetryNonce, cancelUpdateRetry, sendUpdate]);

  // Stable scalar trigger for the on-device thumbnail backgrounds: the paths array
  // has a fresh identity each render, so depending on it directly would churn the
  // effects, but excluding it entirely drops a LATE background resolution (cold
  // asset cache) from the notification until some other dep changes. The joined
  // string changes only when the resolved backgrounds change, so it re-fires the
  // push exactly when needed.
  // JSON.stringify keeps the key unambiguous: two distinct path lists can never
  // collide into one string (no single delimiter that a path might itself contain).
  const backgroundsKey = androidThumbnailBackgroundPaths ? JSON.stringify(androidThumbnailBackgroundPaths) : '';

  // Track whether the queue-sync effect fired this render cycle so the
  // climb-nav effect can skip its redundant lightweight update.
  const queueSyncedRef = useRef(false);

  // Effect 1: Queue sync — sends the full queue when items change.
  useEffect(() => {
    if (!isActiveRef.current || !stableBoard) {
      return;
    }

    const displayItem = currentClimbRef.current ?? (queueRef.current.length > 0 ? queueRef.current[0] : null);
    if (!displayItem) {
      return;
    }

    const currentIndex = queueRef.current.findIndex((q) => q.uuid === displayItem.uuid);
    if (currentIndex === -1) {
      return;
    }

    queueSyncedRef.current = true;
    // Reset on the next microtask so Effect 2 (climb-nav) sees true during
    // this render's synchronous effect flush, then starts the next render
    // clean. Effect 1 MUST remain declared before Effect 2 in source order —
    // React runs effects top-to-bottom within a render.
    queueMicrotask(() => {
      queueSyncedRef.current = false;
    });

    sendUpdate({
      method: 'full',
      options: {
        climbName: displayItem.climb.name,
        climbDifficulty: displayItem.climb.difficulty,
        angle: displayItem.climb.angle,
        currentIndex,
        totalClimbs: queueRef.current.length,
        hasNext: currentIndex < queueRef.current.length - 1,
        hasPrevious: currentIndex > 0,
        climbUuid: displayItem.climb.uuid,
        sessionId: sessionIdRef.current ?? undefined,
        queueSequence: queueSequenceRef.current,
        queueItemUuid: displayItem.uuid,
        mirrored: displayItem.climb.mirrored === true,
        queue: serializedQueue,
        supportsMirroring: boardSupportsMirroring(stableBoard.boardName, stableBoard.layoutId),
        widgetNavigationAllowed,
        isPartySession,
        boardConnection,
        holderDisplayName,
        bulbOpensApp,
        boardConnecting,
        renderMode,
        androidThumbnailOverlayPath: getCurrentAndroidOverlayPath(),
        androidThumbnailBackgroundPaths: getCurrentAndroidBackgroundPaths(),
        androidBokehJson: androidBokehJsonRef.current,
      },
    });
  }, [
    androidThumbnailOverlayLoadKey,
    androidThumbnailOverlayPath,
    // Depend on backgroundsKey, not the array itself: it changes only when the
    // resolved backgrounds change, so it re-fires the push when late-resolving
    // backgrounds arrive (the array is read at effect time).
    backgroundsKey,
    // A string, so it fires only when the card's look changes, including a
    // mid-session kill switch flip.
    androidBokehJson,
    boardConnection,
    getCurrentAndroidBackgroundPaths,
    getCurrentAndroidOverlayPath,
    holderDisplayName,
    bulbOpensApp,
    boardConnecting,
    isPartySession,
    // Read by nothing in the payload: the iOS card's footer reads native's
    // pairing at render, so a forget only needs the push.
    nativePairingRevision,
    // A board-look change must push mid-session so the iOS widget re-fetches
    // its thumbnail in the new mode.
    renderMode,
    serializedQueue,
    sendUpdate,
    queueSequence,
    stableBoard,
    widgetNavigationAllowed,
  ]);

  // Effect 2: Climb navigation — lightweight update with only scalar data.
  useEffect(() => {
    if (!isActiveRef.current || !stableBoard) {
      return;
    }
    if (queueSyncedRef.current) {
      return;
    }

    const displayItem = currentClimbQueueItem ?? (queue.length > 0 ? queue[0] : null);
    if (!displayItem) {
      return;
    }

    const currentIndex = queue.findIndex((q) => q.uuid === displayItem.uuid);
    if (currentIndex === -1) {
      return;
    }

    sendUpdate({
      method: 'climb',
      options: {
        climbName: displayItem.climb.name,
        climbDifficulty: displayItem.climb.difficulty,
        angle: displayItem.climb.angle,
        currentIndex,
        totalClimbs: queue.length,
        hasNext: currentIndex < queue.length - 1,
        hasPrevious: currentIndex > 0,
        climbUuid: displayItem.climb.uuid,
        sessionId: sessionIdRef.current ?? undefined,
        queueSequence: queueSequenceRef.current,
        queueItemUuid: displayItem.uuid,
        mirrored: displayItem.climb.mirrored === true,
        supportsMirroring: boardSupportsMirroring(stableBoard.boardName, stableBoard.layoutId),
        widgetNavigationAllowed,
        isPartySession,
        boardConnection,
        holderDisplayName,
        bulbOpensApp,
        boardConnecting,
        renderMode,
        androidThumbnailOverlayPath: getCurrentAndroidOverlayPath(),
        androidThumbnailBackgroundPaths: getCurrentAndroidBackgroundPaths(),
        androidBokehJson: androidBokehJsonRef.current,
      },
    });
  }, [
    androidThumbnailOverlayLoadKey,
    androidThumbnailOverlayPath,
    // See Effect 1: backgroundsKey re-fires the push on a late background resolution.
    backgroundsKey,
    // A string, so it fires only when the card's look changes, including a
    // mid-session kill switch flip.
    androidBokehJson,
    boardConnection,
    currentClimbQueueItem,
    sendUpdate,
    getCurrentAndroidBackgroundPaths,
    getCurrentAndroidOverlayPath,
    holderDisplayName,
    bulbOpensApp,
    boardConnecting,
    isPartySession,
    queue,
    // See Effect 1: a board-look change must push mid-session.
    renderMode,
    stableBoard,
    widgetNavigationAllowed,
  ]);

  return { activityStartCount };
}
