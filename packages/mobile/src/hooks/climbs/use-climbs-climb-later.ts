// The Climb later shelf above the Climbs list (#6002): when it goes up, how long
// it stays, and hiding it. The day and visit rule is `climb-later-shelf-rule.ts`.
//
// It is judged when Climbs gains focus, when the app comes back from the
// background and when the board changes, and at no other time, so it never comes
// or goes for the clock while the climber is looking.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect, useIsFocused } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { UserBoard } from '@boardsesh/shared-schema';
import { climbLaterShelfShown, climbLaterShelfTapped } from '@boardsesh/analytics';
import { climbLaterStore } from '@boardsesh/climb-actions';
import { isGymViewerResolved } from '../../components/gym-page/gym-page-view-model';
import type { VisibleRowsStore } from '../../components/ClimbListScrollAhead';
import { track } from '../../lib/analytics';
import {
  climbLaterShelfTurn,
  hasSettledClimbLaterSave,
  type ClimbLaterShelfTurn,
} from '../../lib/climb-later/climb-later-shelf-rule';
import {
  noteClimbLaterShelfSeen,
  readClimbLaterShelf,
  setClimbLaterShelfHidden,
  useClimbLaterShelfHidden,
} from '../../lib/climb-later/climb-later-shelf-state';
import { nowMs } from '../../lib/clock';
import { hapticSelection } from '../../lib/haptics';
import { useAuth } from '../../providers/auth-provider';
import { useToast } from '../../providers/toast-provider';
import { useIsOffline } from '../use-is-offline';
import { useViewerUserId } from '../use-viewer-user-id';
import { climbLaterShelfScope, useFittingClimbLater, type FittingClimbLater } from './use-fitting-climb-later';

/**
 * How long after the rows are on screen the shelf may still come in above them.
 * Later it would push the list down under a thumb, so it waits for the next
 * visit to Climbs. A guess.
 */
export const CLIMB_LATER_LANDING_MS = 600;

/** With no rows to push down, how long the other prompts wait for the shelf's answer. A guess. */
export const CLIMB_LATER_ANSWER_MS = 5000;

/** What the last judgement came to, for one climber on one board. */
type Showing = {
  scope: string;
  userId: string;
  /** Null when the shelf is not due: used up today, or hidden. */
  turn: ClimbLaterShelfTurn | null;
  /** `waiting` for the climbs, `up`, or `lapsed` until the next judgement. */
  status: 'waiting' | 'up' | 'lapsed';
  /** Half of it has been on screen. */
  seen: boolean;
};

export type ClimbsClimbLater = {
  /** The shelf heads the list; the first-connect card and the tips wait. */
  visible: boolean;
  /** Nothing drawn, but the shelf may still turn up, or a name search covers it: the card and tips wait. */
  pending: boolean;
  /** The climbs to draw, or null with nothing to draw. */
  fitting: FittingClimbLater | null;
  userId: string | null;
  /** Climbs is in front and this showing has not been seen: measure it, and call `onSeen` once half is on screen. */
  awaitingSight: boolean;
  onSeen: () => void;
  onHide: () => void;
};

export type ClimbsListPosition = {
  /** The name typed in search. Any name puts the shelf away. */
  name: string;
  visibleRowsStore: Pick<VisibleRowsStore, 'getFirst'>;
};

const readHasSaves = () => climbLaterStore.getSaves().length > 0;

function judged(previous: Showing | null, next: Pick<Showing, 'scope' | 'userId' | 'turn'>): Showing {
  const before = previous?.scope === next.scope ? previous : null;
  // A shelf that is up stays up while its visit goes on, or until it is seen.
  if (before?.status === 'up' && next.turn !== null && (next.turn === 'continuing' || !before.seen)) {
    return { ...before, turn: next.turn };
  }
  return { ...next, status: next.turn === null ? 'lapsed' : 'waiting', seen: false };
}

export function useClimbsClimbLater(
  board: UserBoard | null | undefined,
  climbCount: number,
  { name, visibleRowsStore }: ClimbsListPosition,
): ClimbsClimbLater {
  const { t } = useTranslation('common');
  const { showToast } = useToast();
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const viewerUserId = useViewerUserId();
  const userId = isAuthenticated ? viewerUserId : null;
  const isOffline = useIsOffline();
  const isFocused = useIsFocused();
  const hidden = useClimbLaterShelfHidden(userId);
  const storeStatus = useSyncExternalStore(
    climbLaterStore.subscribe,
    climbLaterStore.getStatus,
    climbLaterStore.getStatus,
  );
  // Only whether there are any, so a save does not render the Climbs screen again.
  const hasSaves = useSyncExternalStore(climbLaterStore.subscribe, readHasSaves, readHasSaves);
  const scope = userId && board ? climbLaterShelfScope(userId, board) : null;
  const boardType = board?.boardType ?? '';

  const [showing, setShowing] = useState<Showing | null>(null);
  const current = scope !== null && showing?.scope === scope ? showing : null;
  const { fitting, failed } = useFittingClimbLater({
    board,
    userId,
    scope,
    // Once it is due, even when it comes too late for this visit: the next one
    // has the answer at hand.
    enabled: !hidden && storeStatus === 'ready' && hasSaves && current !== null && current.turn !== null,
  });
  const totalCount = fitting?.totalCount ?? 0;

  const latest = useRef({ userId, scope, showing, current, isFocused, totalCount });
  latest.current = { userId, scope, showing, current, isFocused, totalCount };

  const judge = useCallback(() => {
    const { userId: viewer, scope: viewerScope } = latest.current;
    if (!viewer || !viewerScope) {
      setShowing(null);
      return;
    }
    const turn = climbLaterShelfTurn(readClimbLaterShelf(viewer), nowMs());
    setShowing((previous) => judged(previous, { scope: viewerScope, userId: viewer, turn }));
  }, []);

  /** The visit lasts until the climber last had the shelf's list in front of them. */
  const keepVisit = useCallback(() => {
    const { showing: leaving } = latest.current;
    if (leaving?.status === 'up' && leaving.seen) {
      noteClimbLaterShelfSeen(leaving.userId, 'continuing', nowMs());
    }
  }, []);

  // Before paint, so the new board's rows and shelf arrive together. A board
  // picked behind another screen waits for the focus below.
  useLayoutEffect(() => {
    if (latest.current.isFocused) {
      keepVisit();
      judge();
    }
  }, [scope, judge, keepVisit]);

  useFocusEffect(
    useCallback(() => {
      judge();
      let isAway = false;
      const subscription = AppState.addEventListener('change', (appState) => {
        if (appState === 'active') {
          // A glance at Control Center is not a return.
          if (isAway) {
            isAway = false;
            judge();
          }
          return;
        }
        // iOS passes through `inactive` on the way back too. Writing then would
        // turn an afternoon away into the same visit.
        if (!isAway) {
          keepVisit();
        }
        isAway = isAway || appState === 'background';
      });
      return () => {
        subscription.remove();
        if (!isAway) {
          keepVisit();
        }
      };
    }, [judge, keepVisit]),
  );

  const isWaiting = current?.status === 'waiting';
  const nothingToWaitFor =
    name !== '' || failed || storeStatus === 'unsupported' || (storeStatus === 'ready' && !hasSaves);
  // Before paint again: with the climbs already cached, the shelf is there from
  // the first frame.
  useLayoutEffect(() => {
    const settle = (status: Showing['status']) =>
      setShowing((previous) => (previous === current && previous ? { ...previous, status } : previous));
    if (current?.status === 'up' && fitting?.climbs.length === 0) {
      settle('lapsed');
    }
    if (!isWaiting) {
      return;
    }
    if (nothingToWaitFor) {
      settle('lapsed');
      return;
    }
    if (fitting) {
      const savedAt = fitting.climbs.flatMap(
        (climb) => climbLaterStore.getSave({ boardType, climbUuid: climb.uuid })?.savedAt ?? [],
      );
      const isAtTop = visibleRowsStore.getFirst() === 0;
      settle(isAtTop && hasSettledClimbLaterSave(savedAt, nowMs()) ? 'up' : 'lapsed');
    }
  }, [current, isWaiting, nothingToWaitFor, fitting, boardType, visibleRowsStore]);

  const hasRows = climbCount > 0;
  useEffect(() => {
    if (!isWaiting) {
      return;
    }
    const timer = setTimeout(
      () => setShowing((previous) => (previous?.status === 'waiting' ? { ...previous, status: 'lapsed' } : previous)),
      hasRows ? CLIMB_LATER_LANDING_MS : CLIMB_LATER_ANSWER_MS,
    );
    return () => clearTimeout(timer);
    // Another board starts its own wait.
  }, [isWaiting, hasRows, scope]);

  const isUp = current?.status === 'up' && !hidden;
  const visible = isUp && name === '' && fitting !== null && fitting.climbs.length > 0;

  const isViewerKnown = isGymViewerResolved(authLoading, isAuthenticated, userId ?? undefined);
  const mayHaveSaves = storeStatus === 'loading' || (storeStatus === 'ready' && hasSaves);
  // `current` is null for the moment before the first judgement: the first-connect
  // card must not mount, and spend a launch, in that moment.
  const mayTurnUp = scope !== null && !hidden && mayHaveSaves && (current === null || isWaiting);
  const pending = !visible && (mayTurnUp || isUp || (!!board && !isViewerKnown && !isOffline));

  const onSeen = useCallback(() => {
    const { current: seenShowing, totalCount: climbs } = latest.current;
    if (seenShowing?.status !== 'up' || seenShowing.seen || !seenShowing.turn) {
      return;
    }
    noteClimbLaterShelfSeen(seenShowing.userId, seenShowing.turn, nowMs());
    if (seenShowing.turn === 'new') {
      const event = climbLaterShelfShown({ climbs });
      track(event.name, event.properties);
    }
    setShowing((previous) => (previous === seenShowing ? { ...previous, seen: true, turn: 'continuing' } : previous));
  }, []);

  const onHide = useCallback(() => {
    const { userId: viewer } = latest.current;
    if (!viewer) {
      return;
    }
    hapticSelection();
    const event = climbLaterShelfTapped({ target: 'hide', position: null });
    track(event.name, event.properties);
    // The showing stays as it is underneath, so Undo puts the shelf straight back.
    setClimbLaterShelfHidden(viewer, true);
    showToast(t('climbLater.shelf.hiddenToast'), 'info', undefined, {
      label: t('climbLater.undo'),
      onPress: () => {
        hapticSelection();
        setClimbLaterShelfHidden(viewer, false);
      },
    });
  }, [showToast, t]);

  const awaitingSight = visible && isFocused && !current?.seen;
  return useMemo(
    () => ({ visible, pending, fitting: visible ? fitting : null, userId, awaitingSight, onSeen, onHide }),
    [visible, pending, fitting, userId, awaitingSight, onSeen, onHide],
  );
}
