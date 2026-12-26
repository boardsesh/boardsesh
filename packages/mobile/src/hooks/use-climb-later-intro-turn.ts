import { useEffect, useRef, useState } from 'react';
import { AppState, Keyboard } from 'react-native';
import * as Linking from 'expo-linking';
import { useSegments } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { climbLaterStore } from '@boardsesh/climb-actions';
import { isClimbLaterCountSettled } from '../lib/climb-later/climb-later-count-settled';
import {
  climbLaterIntroContent,
  decideClimbLaterIntroTurn,
  isQuietTab,
  type ClimbLaterIntroContent,
} from '../lib/climb-later/climb-later-intro-rule';
import { giveUpClimbLaterIntroForLaunch } from '../lib/climb-later/climb-later-intro-state';
import { useConsentSettled } from '../lib/consent-hooks';
import { noteLaunchPrompt, wasOtherLaunchPromptShown } from '../lib/launch-prompts';
import { useLogbookImportOnboardingEnabled } from '../lib/logbook-import/logbook-import-flag';
import { logbookOfferVerdictFor, useLogbookOfferVerdict } from '../lib/logbook-import/logbook-offer-session';
import { wasFirstBoardPickerShownThisLaunch } from '../lib/onboarding/first-board-picker-session';
import { wasOpenedFromNotification } from '../lib/onboarding/launch-notification';
import { isAnyDialogOpen } from '../lib/open-dialogs';
import { isAnySheetVisible, useAnySheetVisible } from '../lib/sheet-visibility-store';
import { useDrawerHost } from '../providers/drawer-host-provider';
import { useFeatureFlagsResolved } from '../providers/feature-flags-provider';
import { useLaunchReady } from '../providers/launch-ready-context';
import { useQueueRestored, useQueueSessionId } from '../providers/queue-provider';
import { useIsOffline } from './use-is-offline';

/** How long a tab has to be quiet first, so the other launch prompts have gone up. A guess. */
export const CLIMB_LATER_INTRO_QUIET_MS = 2500;
/** How many quiet moments pass before the sheet opens without the number. */
const CHECKS_FOR_THE_LIST = 3;

/**
 * Waits for the one moment the Climb later introduction may come up, and calls
 * `onTurn` with what it can say then. Mounted only for a climber who is owed it.
 */
export function useClimbLaterIntroTurn(userId: string, onTurn: (content: ClimbLaterIntroContent) => void): void {
  const queryClient = useQueryClient();
  const launchReady = useLaunchReady();
  const flagsResolved = useFeatureFlagsResolved();
  const consentSettled = useConsentSettled();
  const queueRestored = useQueueRestored();
  const { sessionId } = useQueueSessionId();
  const { playDrawerPaneProps } = useDrawerHost();
  const offline = useIsOffline();
  const offerEnabled = useLogbookImportOnboardingEnabled();
  const offerVerdict = useLogbookOfferVerdict(userId, offerEnabled);
  const isSheetVisible = useAnySheetVisible();
  const segments: readonly string[] = useSegments();

  const ready = launchReady && flagsResolved && consentSettled && queueRestored;
  // A live session, which a workout always runs in, or the player in a pane
  // beside the tab with a climb the climber opened there. Everywhere else the
  // player and a video are pages of their own, over the tabs.
  const isBusy = sessionId !== null || playDrawerPaneProps?.openTarget != null;
  const page = segments.join('/');
  const isQuiet = isQuietTab(segments) && !isSheetVisible && !isBusy;

  const [openedByLink, setOpenedByLink] = useState<boolean | undefined>(undefined);
  useEffect(() => {
    let isCurrent = true;
    void Linking.getInitialURL()
      .catch(() => null)
      .then((launchUrl) => {
        if (isCurrent) {
          setOpenedByLink(launchUrl !== null);
        }
      });
    return () => {
      isCurrent = false;
    };
  }, []);

  const onTurnRef = useRef(onTurn);
  onTurnRef.current = onTurn;
  const listChecks = useRef(0);

  // `page` starts the wait again when the climber changes tabs, `offerVerdict`
  // when "bring your logbook" has decided.
  useEffect(() => {
    if (!ready || !isQuiet) {
      return undefined;
    }
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      const listStatus = climbLaterStore.getStatus();
      const climbs = climbLaterStore.getCount();
      const countSettled = isClimbLaterCountSettled(queryClient, userId);
      listChecks.current += 1;
      const turn = decideClimbLaterIntroTurn({
        ready,
        openedForSomething: wasOpenedFromNotification() || openedByLink,
        otherPromptShown: wasOtherLaunchPromptShown('climbLaterIntro') || wasFirstBoardPickerShownThisLaunch(),
        logbookOffer: logbookOfferVerdictFor(userId, offerEnabled),
        offline,
        // What has no hook, or can change between two renders.
        quiet:
          AppState.currentState === 'active' && !Keyboard.isVisible() && !isAnySheetVisible() && !isAnyDialogOpen(),
        listStatus,
        countSettled,
        climbs,
        waitedForList: listChecks.current >= CHECKS_FOR_THE_LIST,
      });
      if (turn === 'wait') {
        timer = setTimeout(check, CLIMB_LATER_INTRO_QUIET_MS);
      } else if (turn === 'show') {
        noteLaunchPrompt('climbLaterIntro');
        onTurnRef.current(climbLaterIntroContent(listStatus, climbs, countSettled));
      } else if (turn === 'give-up') {
        giveUpClimbLaterIntroForLaunch(userId);
      }
    };
    timer = setTimeout(check, CLIMB_LATER_INTRO_QUIET_MS);
    return () => clearTimeout(timer);
  }, [ready, isQuiet, page, openedByLink, userId, offerEnabled, offerVerdict, offline, queryClient]);
}
