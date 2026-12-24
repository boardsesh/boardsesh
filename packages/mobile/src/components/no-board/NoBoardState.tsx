// What Climbs shows when no board is bound: the "Pick your board" placard, or,
// for an account with no boards at all, a read-only preview of real climbs.
//
// A child of the Climbs screen on purpose. That screen returns early for this
// state, so every hook the choice needs has to live below the return: a hook
// added to the screen itself changes its hook count the moment a board binds
// (BOARDSESH-K1 / BOARDSESH-K2).
//
// Nothing here binds a board. The preview only names a setup to search.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useIsFocused, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { EmptyState } from '../EmptyState';
import { Button } from '../Button';
import { NoBoardClimbsPreview, type NoBoardPreviewSearchOutcome } from './NoBoardClimbsPreview';
import { useAuth } from '../../providers/auth-provider';
import { useFeatureFlagsResolved, useNoBoardPreviewEnabled } from '../../providers/feature-flags-provider';
import { useIsOffline } from '../../hooks/use-is-offline';
import { useMyBoards, usePopularBoardConfigs, useProfile } from '../../lib/graphql/hooks';
import { track } from '../../lib/analytics';
import { nowMs } from '../../lib/clock';
import { accountAgeHours } from '../../lib/account-age';
import { noBoardPickerHref } from '../../lib/boards/first-board-mode';
import {
  decideNoBoardState,
  isProfileSettled,
  resolvePreviewConfigs,
  type NoBoardPreviewConfig,
  type NoBoardQueryStatus,
  type SettledNoBoardDecision,
} from '../../lib/boards/no-board-preview';
// The picker and the board builder read the popular list with this same input,
// so all three share one cache entry.
const POPULAR_CONFIGS_INPUT = { limit: 12 };

/** Why a preview that was decided on never got its climbs on screen. */
type PreviewSearchFailure = 'search_error' | 'no_climbs';

function queryStatus(hasData: boolean, isError: boolean): NoBoardQueryStatus {
  if (hasData) {
    return 'ready';
  }
  return isError ? 'error' : 'pending';
}

export function NoBoardState({ tabBarSearchName }: { tabBarSearchName?: string }) {
  const router = useRouter();
  const { t } = useTranslation('climbs');
  // Climbs is the app's entry tab, so this mounts underneath whatever is pushed
  // over it: the launch gate's first-board picker for a new account, most of
  // all. Nothing is searched and nothing is reported until the climber is
  // actually looking at it.
  const isFocused = useIsFocused();
  const { isAuthenticated, isLoading: isAuthLoading } = useAuth();
  const isOffline = useIsOffline();
  const flagsResolved = useFeatureFlagsResolved();
  const previewEnabled = useNoBoardPreviewEnabled();
  // The roster the drawer host keeps warm (same key), so this is usually a
  // cache read.
  const { data: boardConnection, isError: isBoardsError } = useMyBoards(undefined, { enabled: isAuthenticated });
  const boardsStatus = queryStatus(boardConnection !== undefined, isBoardsError);
  const ownedBoardCount = boardConnection?.boards.length ?? 0;

  const {
    data: profile,
    isPending: isProfilePending,
    isFetching: isProfileFetching,
  } = useProfile({ enabled: isAuthenticated });
  const accountCreatedAt = profile?.createdAt;

  // Only asked for once the preview is still possible: a climber with boards of
  // their own never pays for it here, and neither does anyone while the kill
  // switch could still land (an unresolved flag bag reads as "enabled").
  const previewPossible =
    isAuthenticated && flagsResolved && previewEnabled && boardsStatus === 'ready' && ownedBoardCount === 0;
  const { data: popularConnection, isError: isPopularError } = usePopularBoardConfigs(POPULAR_CONFIGS_INPUT, {
    enabled: previewPossible,
  });
  const popularConfigs = popularConnection?.configs;
  const previewConfigs = useMemo(() => resolvePreviewConfigs(popularConfigs), [popularConfigs]);

  const decision = decideNoBoardState({
    authSettled: !isAuthLoading,
    isAuthenticated,
    isOffline,
    flagsResolved,
    previewEnabled,
    boardsStatus,
    ownedBoardCount,
    profileSettled: isProfileSettled({
      hasProfile: !!profile,
      isPending: isProfilePending,
      isFetching: isProfileFetching,
    }),
    popularStatus: queryStatus(popularConnection !== undefined, isPopularError),
    previewConfigs,
  });

  // Keep the chosen setups through background refetches. A change in
  // eligibility (including a live kill switch) always ends the preview.
  const [held, setHeld] = useState<Extract<SettledNoBoardDecision, { status: 'preview' }> | null>(null);
  // The preview has shown climbs. From then on it stays: a later board type
  // whose search fails is the list's own problem to show, not a reason to take
  // the whole screen away.
  const [previewReady, setPreviewReady] = useState(false);
  // The first search failed or came back empty, so the placard is back.
  const [searchFailure, setSearchFailure] = useState<PreviewSearchFailure | null>(null);

  const handleSearchSettled = useCallback((outcome: NoBoardPreviewSearchOutcome) => {
    if (outcome === 'ready') {
      setPreviewReady(true);
      return;
    }
    setSearchFailure(outcome === 'error' ? 'search_error' : 'no_climbs');
  }, []);

  if (held && (!isAuthenticated || !previewEnabled || ownedBoardCount > 0)) {
    setHeld(null);
    setPreviewReady(false);
    setSearchFailure(null);
  } else if (!held && decision.status === 'preview') {
    setHeld(decision);
  }

  // The offline search adapter can answer with an empty page. Retry either
  // kind of failure after an outage, and errors alone on a return to Climbs.
  const wasFocusedRef = useRef(isFocused);
  useEffect(() => {
    if (isOffline) {
      setSearchFailure(null);
    } else if (isFocused && !wasFocusedRef.current) {
      setSearchFailure((failure) => (failure === 'search_error' ? null : failure));
    }
    wasFocusedRef.current = isFocused;
  }, [isFocused, isOffline]);

  let shown: SettledNoBoardDecision | null = held ?? (decision.status === 'pending' ? null : decision);
  if (held && !previewReady) {
    const fallbackReason = isOffline ? 'offline' : searchFailure;
    if (fallbackReason) {
      shown = { status: 'placard', fallbackReason, ownedBoardCount: 0 };
    }
  }

  // The switch and connectivity can change repeatedly during one mount.
  const reportedVariants = useRef(new Set<SettledNoBoardDecision['status']>());
  useEffect(() => {
    if (!isFocused || !shown || (shown.status === 'preview' && !previewReady)) {
      return;
    }
    if (reportedVariants.current.has(shown.status)) {
      return;
    }
    reportedVariants.current.add(shown.status);
    track(SHARED_EVENTS.ClimbsNoBoardStateViewed, {
      variant: shown.status,
      owned_board_count: shown.ownedBoardCount,
      account_age_hours: accountAgeHours(accountCreatedAt, nowMs()),
      preview_board_type: shown.status === 'preview' ? shown.configs[0].boardName : null,
      fallback_reason: shown.status === 'placard' ? shown.fallbackReason : null,
    });
  }, [isFocused, shown, previewReady, accountCreatedAt]);

  // The picker's no-board entry (#5654): a climber with no boards at all gets
  // "Where do you climb?" there, with the gym search, the builder and the
  // Bluetooth scan; one whose active board was only cleared gets their list.
  // Deliberately NOT tagged as onboarding: this state shows any time no board
  // is bound, not just first-run, so a bind from it must not fire the
  // activation event or arm the reveal banner.
  const handleFindBoard = useCallback(() => {
    router.push(noBoardPickerHref('cta'));
  }, [router]);

  // A tap on a previewed climb opens the picker, not the climb: opening one
  // needs a board to draw and light it on. The row's hint says so.
  const handlePreviewClimbPress = useCallback(
    (config: NoBoardPreviewConfig, rowIndex: number) => {
      track(SHARED_EVENTS.NoBoardPreviewClimbTapped, { board_type: config.boardName, row_index: rowIndex });
      router.push(noBoardPickerHref('preview_row'));
    },
    [router],
  );

  // The lit board at the top of the preview is the first climb of the page, so
  // it reports as place 0 of the same event and opens the same picker.
  const handlePreviewHeroPress = useCallback(
    (config: NoBoardPreviewConfig) => {
      track(SHARED_EVENTS.NoBoardPreviewClimbTapped, { board_type: config.boardName, row_index: 0 });
      router.push(noBoardPickerHref('preview_hero'));
    },
    [router],
  );

  if (shown?.status === 'preview') {
    return (
      <NoBoardClimbsPreview
        configs={shown.configs}
        active={isFocused}
        onFindBoard={handleFindBoard}
        onClimbPress={handlePreviewClimbPress}
        onHeroPress={handlePreviewHeroPress}
        searchName={tabBarSearchName ?? ''}
        inlineSearch={tabBarSearchName === undefined}
        onSearchSettled={handleSearchSettled}
      />
    );
  }

  return (
    <EmptyState
      testID="no-board-placard"
      size="screen"
      style={{ paddingTop: 120 }}
      icon="boards"
      title={t('mobile.emptyState.noBoard.title')}
      body={t('mobile.emptyState.noBoard.subtitle')}
      actions={<Button title={t('mobile.emptyState.noBoard.cta')} onPress={handleFindBoard} variant="filled" />}
    />
  );
}
