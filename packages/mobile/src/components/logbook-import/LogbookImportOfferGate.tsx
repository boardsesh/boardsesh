import { useEffect, useRef } from 'react';
import { router, useSegments } from 'expo-router';
import * as Linking from 'expo-linking';
import { onlineManager } from '@tanstack/react-query';
import type { LogbookImportOffer } from '@boardsesh/graphql/operations';
import { getConsentSnapshot } from '../../lib/consent-state';
import { useConsentSettled } from '../../lib/consent-hooks';
import { wasLaunchPromptShown } from '../../lib/launch-prompts';
import { scheduleIdleTask } from '../../lib/schedule-idle-task';
import { hasSeenOnboarding } from '../../lib/onboarding/onboarding-storage';
import { wasFirstBoardPickerShownThisLaunch } from '../../lib/onboarding/first-board-picker-session';
import { useProfile } from '../../lib/graphql/hooks';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import { useLogbookImportOnboardingEnabled } from '../../lib/logbook-import/logbook-import-flag';
import {
  decideLogbookOffer,
  isOtherLaunchScreen,
  type LogbookOfferGateInput,
} from '../../lib/logbook-import/logbook-offer-gate';
import {
  noteLogbookOfferOpened,
  settleLogbookOfferVerdict,
  wasLogbookOfferOpenedThisLaunch,
} from '../../lib/logbook-import/logbook-offer-session';
import { loadLogbookImportOffer } from '../../lib/logbook-import/use-logbook-offer';
import { LAUNCH_OFFER_TIMEOUT_MS, withOfferDeadline } from '../../lib/logbook-import/logbook-offer-deadline';
import {
  isLogbookOfferSnoozedFor,
  noteLogbookOfferRead,
  syncLogbookOfferSnoozeAccount,
} from '../../lib/logbook-import/logbook-offer-snooze';
import { isLogbookImportBrand } from '../../lib/logbook-import/logbook-import-model';
import { useAuth } from '../../providers/auth-provider';
import { useFeatureFlagsResolved } from '../../providers/feature-flags-provider';
import { useLaunchReady } from '../../providers/launch-ready-context';

// Once per JS session per account: a re-render must never push a second copy.
let decidedForUser: string | null = null;
// Another screen has been on top this launch (one prompt per launch).
let otherScreenSeen = false;

/** Test seam: a cold start for each case. */
export function resetLogbookImportOfferGateForTests(): void {
  decidedForUser = null;
  otherScreenSeen = false;
}

/**
 * Opens the once-only "bring your logbook" page at launch, after consent, the
 * first-board picker and the MoonBoard invite, for a signed-in climber the
 * server has an offer for. Renders nothing.
 *
 * Flag off or signed out, it mounts nothing else: no offer read, no board read,
 * and the MoonBoard invite runs as before. The policy is `decideLogbookOffer`,
 * a pure function; this component gathers its inputs the same two-pass way as
 * `MoonBoardImportInviteGate` (cheap synchronous reasons first, then the reads),
 * and publishes its verdict so the invite can wait for it.
 */
export function LogbookImportOfferGate() {
  const enabled = useLogbookImportOnboardingEnabled();
  const { isAuthenticated, isLoading } = useAuth();
  // Sign-out drops the "no offer for a while" stamp, so the next account starts clean.
  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      syncLogbookOfferSnoozeAccount(null);
    }
  }, [isAuthenticated, isLoading]);
  if (!enabled || !isAuthenticated) {
    return null;
  }
  return <LogbookImportOfferDecider />;
}

function LogbookImportOfferDecider() {
  const launchReady = useLaunchReady();
  const flagsResolved = useFeatureFlagsResolved();
  const consentSettled = useConsentSettled();
  const ready = launchReady && flagsResolved && consentSettled;
  const { data: profile } = useProfile();
  const userId = profile?.id;
  const { data: activeBoard, isError: activeBoardFailed } = useActiveBoard();
  // `undefined` while the stored board loads; a climber with no ticks is offered the board they are on.
  // A failed local read counts as no board, so the verdict (and the invite behind it) never stalls.
  const activeBoardLoaded = activeBoard !== undefined || activeBoardFailed;
  const activeBoardType = activeBoard?.boardType ?? null;
  const segments = useSegments();
  const topSegment: string | undefined = segments[0];
  const onTabs = topSegment === '(tabs)';
  // The latest route for the re-check after the reads, without restarting them.
  const onTabsRef = useRef(onTabs);
  onTabsRef.current = onTabs;

  // Declared before the decision so it has run when the decision reads it.
  useEffect(() => {
    if (isOtherLaunchScreen(topSegment) && !wasLogbookOfferOpenedThisLaunch()) {
      otherScreenSeen = true;
    }
  }, [topSegment]);

  // An account switch drops the last account's stamp.
  useEffect(() => {
    if (userId !== undefined) {
      syncLogbookOfferSnoozeAccount(userId);
    }
  }, [userId]);

  useEffect(() => {
    if (userId === undefined || decidedForUser === userId || !activeBoardLoaded) {
      return;
    }

    const sharedInput = {
      enabled: true,
      signedIn: true,
      ready,
      userId,
    } satisfies Partial<LogbookOfferGateInput>;
    const launchInput = (): Omit<
      LogbookOfferGateInput,
      'enabled' | 'signedIn' | 'ready' | 'userId' | 'launchedByDeepLink' | 'onboardingSeen' | 'offer'
    > => ({
      shownThisLaunch: wasLogbookOfferOpenedThisLaunch(),
      firstBoardPickerShown: wasFirstBoardPickerShownThisLaunch(),
      offline: !onlineManager.isOnline(),
      offerReadSnoozed: isLogbookOfferSnoozedFor(userId),
      onTabs: onTabsRef.current,
      otherScreenThisLaunch: otherScreenSeen || wasLaunchPromptShown('climbLaterIntro'),
    });

    const settle = (settled: 'shown' | 'none') => {
      decidedForUser = userId;
      settleLogbookOfferVerdict(userId, settled);
    };

    // Optimistic stand-ins for what only the reads can tell.
    const preflight = decideLogbookOffer({
      ...sharedInput,
      ...launchInput(),
      launchedByDeepLink: false,
      onboardingSeen: true,
      offer: { boardType: 'kilter' },
    });
    if (preflight === 'wait') {
      return;
    }
    if (preflight === 'none') {
      settle('none');
      return;
    }

    let cancelled = false;
    const interaction = scheduleIdleTask(() => {
      void (async () => {
        let launchUrl: string | null = null;
        try {
          launchUrl = await Linking.getInitialURL();
        } catch {
          launchUrl = null;
        }
        const onboardingSeen = await hasSeenOnboarding();
        if (cancelled) {
          return;
        }
        // The cheap answers first: a launch through a link, or before the
        // walkthrough, never shows the page, so it never costs the server a read.
        const beforeRead = decideLogbookOffer({
          ...sharedInput,
          ...launchInput(),
          launchedByDeepLink: launchUrl !== null,
          onboardingSeen,
          offer: { boardType: 'kilter' },
        });
        if (beforeRead !== 'show') {
          if (beforeRead === 'none') {
            settle('none');
          }
          return;
        }
        // Bounded, so the MoonBoard invite waiting on this verdict never hangs.
        // A failed or slow read skips silently and the next launch asks again.
        const answer = await withOfferDeadline<LogbookImportOffer | null | 'failed'>(
          loadLogbookImportOffer(activeBoardType),
          LAUNCH_OFFER_TIMEOUT_MS,
          'failed',
        );
        const offer = answer === 'failed' ? null : answer;
        if (answer === 'failed') {
          noteLogbookOfferRead('failed', userId);
        } else {
          noteLogbookOfferRead(offer && isLogbookImportBrand(offer.boardType) ? 'offer' : 'none', userId);
        }
        if (cancelled || !getConsentSnapshot().settled) {
          return;
        }

        const decision = decideLogbookOffer({
          ...sharedInput,
          // Read again: the picker or another prompt may have opened while the reads ran.
          ...launchInput(),
          launchedByDeepLink: launchUrl !== null,
          onboardingSeen,
          offer,
        });
        if (decision === 'wait') {
          return;
        }
        if (decision === 'none') {
          settle('none');
          return;
        }
        noteLogbookOfferOpened();
        settle('shown');
        router.push({ pathname: '/onboarding', params: { step: 'logbook' } });
      })();
    });

    return () => {
      cancelled = true;
      interaction.cancel();
    };
  }, [activeBoardLoaded, activeBoardType, onTabs, ready, userId]);

  return null;
}
