// The one hook every offline-nudge surface mounts. It answers "may I show this,
// for this board", fires the impression event exactly once, and hands back the
// accept / dismiss actions already wired to persistence and analytics.
//
// Deliberately does NOT read `useSyncStatus()`. The only distinction the gate
// needs is `'off'` vs everything else, and `boardDownloadState` returns `'off'`
// exactly when the scope is absent from `syncEnabledBoards` — so the live sync
// frame adds nothing but a re-render on every progress tick, on screens that are
// virtualised lists (see docs/mobile/react-native-performance.md).

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { UserBoard } from '@boardsesh/shared-schema';
import { boardDownloadState } from '../../components/board-discovery/board-offline-state';
import { useOfflineDownloadsEnabled } from '../../providers/feature-flags-provider';
import { useDownloadedScopeKeys } from '../../offline/use-downloaded-scope-keys';
import { offlineBoardKeyForBoard, useSetting } from '../../settings';
import {
  emptyNudgeState,
  shouldShowNudge,
  withNudgeAccepted,
  withNudgeDismissed,
  withNudgeShown,
} from './nudge-policy';
import type { NudgeSurface, OfflineNudgeState } from './nudge-policy';
import { loadNudgeState, updateNudgeState } from './nudge-storage';
import { useNudgeExposure } from './use-nudge-exposure';
import { trackNudgeAccepted, trackNudgeDismissed, trackNudgeShown } from './nudge-analytics';
import type { NudgeAcceptAction, NudgeEventContext } from './nudge-analytics';

export type UseOfflineNudgeInput = {
  surface: NudgeSurface;
  /** The board to suggest. `null` (no active board) means nothing to suggest. */
  board: UserBoard | null | undefined;
  /**
   * `post_session` only: a store-review prompt is going to appear on this
   * screen, so stay out of its way. Must be the resolved decision, not the bare
   * "≥3 sends" eligibility — see `usePostSessionPrompt`.
   */
  storeReviewWillPrompt?: boolean;
  /** Similar Climbs changes its action when the connection changes. */
  armOnly?: boolean;
};

export type OfflineNudgeController = ReturnType<typeof useNudgeExposure> & {
  /** Render the nudge. False until the persisted state has loaded. */
  visible: boolean;
  /**
   * Record the accept. The caller passes what it actually did, because only the
   * caller knows: the hook can see connectivity, and connectivity is exactly
   * what lies on captive-portal wifi.
   */
  accept: (action: NudgeAcceptAction, nudgeExposureId?: string) => void;
  dismiss: (dismissKind: 'once' | 'forever') => void;
};

export function useOfflineNudge({ surface, board, storeReviewWillPrompt, armOnly }: UseOfflineNudgeInput) {
  const offlineEngineEnabled = useOfflineDownloadsEnabled();
  const [enabledBoards] = useSetting('syncEnabledBoards');
  const [autoOfflineBoards] = useSetting('autoOfflineBoards');
  const { data: downloadedScopeKeys } = useDownloadedScopeKeys();

  // `null` until AsyncStorage answers. Nothing renders before that, so a nudge
  // can't flash on screen and then retract when the cap turns out to be spent.
  const [nudgeState, setNudgeState] = useState<OfflineNudgeState | null>(null);

  // `nudgeState` is the mount-time snapshot and decides visibility only. It must
  // NOT absorb the shown transition (an incremented shownCount / fresh
  // lastShownAtMs fails the very cooldown checks that just passed, retracting
  // the card mid-mount). Writes never build on it: every one goes through
  // `updateNudgeState`, which applies the transition to the latest stored
  // state. A host mounted for a long time (a spotlight, the player's similar
  // climbs) would otherwise save its stale copy back over everything written
  // since — another surface's dismiss-forever, the Strava offer's counts, the
  // cross-prompt cooldown.
  useEffect(() => {
    let cancelled = false;
    loadNudgeState()
      .then((loaded) => {
        if (!cancelled) {
          setNudgeState(loaded);
        }
      })
      // loadNudgeState resolves a read failure to the suppress-everything state,
      // so this only catches a genuinely unexpected throw. Stay silent either way.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  // Persist a transition on top of whatever is stored now.
  const persist = useCallback((transition: (current: OfflineNudgeState) => OfflineNudgeState) => {
    void updateNudgeState(transition).catch(() => undefined);
  }, []);

  const scopeKey = board ? offlineBoardKeyForBoard(board) : null;
  const offlineState = useMemo(
    () =>
      boardDownloadState({
        scopeKey: scopeKey ?? '',
        enabled: scopeKey !== null && enabledBoards.includes(scopeKey),
        isBootstrapDone: false,
        downloaded: scopeKey !== null && (downloadedScopeKeys ?? []).includes(scopeKey),
        isSyncing: false,
        currentTable: null,
      }),
    [scopeKey, enabledBoards, downloadedScopeKeys],
  );

  // "Not now" has to take the card off the screen even on the affordances, which
  // carry no cooldown by design. That is a this-mount decision, not persisted
  // state: come back to the screen and the empty state offers the download again
  // rather than staying a dead end.
  const [dismissedThisMount, setDismissedThisMount] = useState(false);

  const visible =
    board != null &&
    (board.boardType !== 'spray' ||
      surface === 'no_catalog' ||
      surface === 'similar_climbs' ||
      surface === 'hold_heatmap') &&
    scopeKey !== null &&
    nudgeState !== null &&
    !dismissedThisMount &&
    shouldShowNudge({
      surface,
      state: nudgeState,
      nowMs: Date.now(),
      offlineEngineEnabled,
      offlineState,
      autoOfflineBoards: autoOfflineBoards === true,
      storeReviewWillPrompt,
    });

  const offersAllBoards = surface === 'post_session' && enabledBoards.length === 0;
  const downloadAction = surface === 'no_catalog' || armOnly ? 'armed' : 'single_board';
  const primaryAction = surface === 'whats_new' ? 'handoff' : downloadAction;

  const eventContext = useMemo<NudgeEventContext | null>(
    () =>
      board && scopeKey
        ? {
            surface,
            primaryAction,
            offersAllBoards,
            boardType: board.boardType,
            layoutId: board.layoutId,
            scopeKey,
            downloadedBoardCount: (downloadedScopeKeys ?? []).length,
          }
        : null,
    [surface, board, scopeKey, downloadedScopeKeys, primaryAction, offersAllBoards],
  );

  const onShown = useCallback(
    (shown: NudgeEventContext) => {
      trackNudgeShown(shown);
      // Keep the mount snapshot unchanged so the cooldown starts on the next visit.
      const shownAtMs = Date.now();
      persist((current) => withNudgeShown(current, surface, shownAtMs));
    },
    [surface, persist],
  );
  const exposure = useNudgeExposure(visible ? eventContext : null, onShown);

  const accept = useCallback(
    (action: NudgeAcceptAction, nudgeExposureId = exposure.expose()) => {
      if (!eventContext || !exposure.current()) {
        return;
      }
      trackNudgeAccepted({ ...eventContext, nudgeExposureId }, action);
      const acceptedAtMs = Date.now();
      const transition = (current: OfflineNudgeState) => withNudgeAccepted(current, surface, acceptedAtMs);
      persist(transition);
      // The snapshot takes the accept too, so the post-accept quiet hides the card.
      setNudgeState((current) => transition(current ?? emptyNudgeState()));
    },
    [eventContext, exposure, surface, persist],
  );

  const dismiss = useCallback(
    (dismissKind: 'once' | 'forever') => {
      if (!eventContext || !exposure.current()) {
        return;
      }
      trackNudgeDismissed({ ...eventContext, nudgeExposureId: exposure.expose() }, dismissKind);
      const dismissedAtMs = Date.now();
      const transition = (current: OfflineNudgeState) =>
        withNudgeDismissed(current, surface, dismissKind, dismissedAtMs);
      persist(transition);
      setNudgeState((current) => transition(current ?? emptyNudgeState()));
      setDismissedThisMount(true);
    },
    [eventContext, exposure, surface, persist],
  );

  return { visible, accept, dismiss, ...exposure } satisfies OfflineNudgeController;
}
