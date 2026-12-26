import { useEffect, useRef } from 'react';
import { router, useSegments } from 'expo-router';
import * as Linking from 'expo-linking';
import { useQueryClient } from '@tanstack/react-query';
import { getConsentSnapshot } from '../../lib/consent-state';
import { useConsentSettled } from '../../lib/consent-hooks';
import { wasLaunchPromptShown } from '../../lib/launch-prompts';
import { scheduleIdleTask } from '../../lib/schedule-idle-task';
import { hasSeenOnboarding } from '../../lib/onboarding/onboarding-storage';
import { wasFirstBoardPickerShownThisLaunch } from '../../lib/onboarding/first-board-picker-session';
import { useProfile } from '../../lib/graphql/hooks';
import { useActiveBoardIsMoonboard } from '../../hooks/use-active-board-is-moonboard';
import { moonBoardImportStatusQueryOptions } from '../../lib/moonboard-import/use-moonboard-import-status';
import {
  decideMoonBoardImportInvite,
  hasSeenMoonBoardImportInvite,
  markMoonBoardImportInviteSeen,
  type MoonBoardImportInviteInput,
} from '../../lib/moonboard-import/moonboard-import-invite';
import type { MoonBoardImportStatus } from '../../lib/moonboard-import/moonboard-import-api';
import { useSetting } from '../../settings';
import { useAuth } from '../../providers/auth-provider';
import { useFeatureFlagsResolved, useMoonBoardLogbookImportEnabled } from '../../providers/feature-flags-provider';
import { useLaunchReady } from '../../providers/launch-ready-context';
import { useLogbookImportOnboardingEnabled } from '../../lib/logbook-import/logbook-import-flag';
import { logbookOfferVerdictFor, useLogbookOfferVerdict } from '../../lib/logbook-import/logbook-offer-session';

// Once per JS session per account: a re-render must never push a second copy.
let decidedForUser: string | null = null;

/** Test seam: a cold start for each case. */
export function resetMoonBoardImportInviteSessionForTests(): void {
  decidedForUser = null;
}

/**
 * Opens "Bring your MoonBoard logbook, favorites and lists over" once for a signed-in climber whose
 * active board is a MoonBoard, while `moonboard-logbook-import` is on. Renders
 * nothing.
 *
 * Flag off or signed out, it mounts nothing else: no status call, no board read.
 * The policy is `decideMoonBoardImportInvite`, a pure function; this component
 * only gathers its inputs, the same two-pass way as `SendRecoveryGate` (cheap
 * synchronous reasons first, then the reads).
 */
export function MoonBoardImportInviteGate() {
  const enabled = useMoonBoardLogbookImportEnabled();
  const { isAuthenticated } = useAuth();
  if (!enabled || !isAuthenticated) {
    return null;
  }
  return <MoonBoardImportInviteDecider />;
}

function MoonBoardImportInviteDecider() {
  const launchReady = useLaunchReady();
  const flagsResolved = useFeatureFlagsResolved();
  const consentSettled = useConsentSettled();
  const ready = launchReady && flagsResolved && consentSettled;
  const queryClient = useQueryClient();
  const { data: profile } = useProfile();
  const userId = profile?.id;
  const activeBoardIsMoonboard = useActiveBoardIsMoonboard();
  const logbookOfferEnabled = useLogbookImportOnboardingEnabled();
  const logbookOffer = useLogbookOfferVerdict(userId, logbookOfferEnabled);
  const [seenBy] = useSetting('moonboardImportInviteSeenBy');
  const seen = userId !== undefined && hasSeenMoonBoardImportInvite(Array.isArray(seenBy) ? seenBy : [], userId);
  const segments = useSegments();
  const topSegment: string | undefined = segments[0];
  const onTabs = topSegment === '(tabs)';
  // The latest route for the re-check after the reads, without restarting them.
  const onTabsRef = useRef(onTabs);
  onTabsRef.current = onTabs;

  useEffect(() => {
    if (userId === undefined || decidedForUser === userId) {
      return;
    }

    const sharedInput = {
      ready,
      enabled: true,
      signedIn: true,
      userId,
      activeBoardIsMoonboard,
      seen,
      onTabs,
      logbookOffer,
    } satisfies Omit<
      MoonBoardImportInviteInput,
      'launchedByDeepLink' | 'onboardingSeen' | 'status' | 'firstBoardPickerShown'
    >;

    // Optimistic stand-ins for what only the reads can tell. `wait` leaves the
    // session open so a later change (back on the tabs, a MoonBoard picked) asks again.
    const preflight = decideMoonBoardImportInvite({
      ...sharedInput,
      launchedByDeepLink: false,
      firstBoardPickerShown: wasFirstBoardPickerShownThisLaunch(),
      onboardingSeen: true,
      status: { linked: false, importOpen: true, import: null },
    });
    if (preflight === 'wait') {
      return;
    }
    if (preflight === 'none') {
      decidedForUser = userId;
      return;
    }

    let cancelled = false;
    const interaction = scheduleIdleTask(() => {
      void (async () => {
        // A link that resolves into a tab lands on '(tabs)' too; the launch URL
        // is what says the climber came for something else.
        let launchUrl: string | null = null;
        try {
          launchUrl = await Linking.getInitialURL();
        } catch {
          launchUrl = null;
        }
        if (cancelled) {
          return;
        }
        const onboardingSeen = await hasSeenOnboarding();
        if (cancelled) {
          return;
        }
        let status: MoonBoardImportStatus | null;
        try {
          status = await queryClient.fetchQuery(moonBoardImportStatusQueryOptions());
        } catch {
          // An older server (404) or no signal: try next launch. A closed import
          // answers 200 with `importOpen: false`, which the decision reads.
          status = null;
        }
        if (cancelled || !getConsentSnapshot().settled) {
          return;
        }

        const decision = decideMoonBoardImportInvite({
          ...sharedInput,
          onTabs: onTabsRef.current,
          // Read again: "bring your logbook" may have opened while the reads ran.
          logbookOffer: logbookOfferVerdictFor(userId, logbookOfferEnabled),
          launchedByDeepLink: launchUrl !== null,
          // Read again: the picker may have opened while the reads ran.
          firstBoardPickerShown: wasFirstBoardPickerShownThisLaunch(),
          onboardingSeen,
          status,
        });
        if (decision === 'wait') {
          return;
        }
        decidedForUser = userId;
        // The Climb later introduction may be on screen: the invite is still owed next launch.
        if (decision === 'none' || (decision === 'show' && wasLaunchPromptShown('climbLaterIntro'))) {
          return;
        }
        // Seen before it opens: a dismissal, a link or a force-quit all count.
        markMoonBoardImportInviteSeen(userId);
        if (decision === 'show') {
          router.push({ pathname: '/moonboard-import', params: { source: 'invite' } });
        }
      })();
    });

    return () => {
      cancelled = true;
      interaction.cancel();
    };
  }, [activeBoardIsMoonboard, logbookOffer, logbookOfferEnabled, onTabs, queryClient, ready, seen, userId]);

  return null;
}
