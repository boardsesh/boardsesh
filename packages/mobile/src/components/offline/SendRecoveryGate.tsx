import { getConsentSnapshot } from '../../lib/consent-state';
import { useConsentSettled } from '../../lib/consent-hooks';
import { useEffect, useRef } from 'react';
import { wasLaunchPromptShown } from '../../lib/launch-prompts';
import { scheduleIdleTask } from '../../lib/schedule-idle-task';
import { router, useSegments } from 'expo-router';
import * as Linking from 'expo-linking';
import { clearDeadLetterRecoveryNotice, readDeadLetterRecoveryNotice } from '@boardsesh/offline-sync';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { getDatabaseHandle } from '../../db/connection';
import { useOfflineSchemaReady } from '../../db/use-offline-schema-ready';
import { hasSeenOnboarding } from '../../lib/onboarding/onboarding-storage';
import { track } from '../../lib/analytics';
import { reportHandledError } from '../../lib/error-reporting';
import { decideSendRecovery, type SendRecoveryInput } from '../../lib/offline-recovery/send-recovery-decision';
import { useFeatureFlagsResolved, useSendRecoveryGateEnabled } from '../../providers/feature-flags-provider';
import { useLaunchReady } from '../../providers/launch-ready-context';

// Once per JS session, not once per mount — a re-render must never push a second
// copy of the notice.
let announcedThisSession = false;

/** Test seam: put the session guard back so each case starts from a cold start. */
export function resetSendRecoverySessionForTests(): void {
  announcedThisSession = false;
}

/**
 * Tells a climber that the one-time #5335 recovery found sends of theirs that
 * never reached the server. Renders nothing.
 *
 * The recovery itself already happened, before React mounted: it is the data step
 * of schema migration 6, which requeues the rows two transport failures had
 * dead-lettered and leaves a `sync_meta` note saying how many. This component
 * only delivers that note, once, and then removes it.
 *
 * The note is cleared BEFORE the route is pushed, so the notice is shown at most
 * once ever. Losing it to a crash in that instant costs a message, not data —
 * the sends are already back on the queue and will land either way, which is the
 * cheaper failure than telling somebody twice.
 *
 * The decision lives in `decideSendRecovery`, a pure function, so the policy is
 * unit-tested without a renderer. Everyone with nothing to recover — which is
 * almost everyone, and every fresh install — reads one `sync_meta` row and stops.
 *
 * It waits on the launch-ready context and on the feature flags having resolved,
 * because `send-recovery-gate-kill` must be able to stop the push (and the note
 * clear that precedes it) before it happens. The gate never ran from 2.2.0 until
 * #5654 (its `ready` prop was frozen behind the database provider), which is why
 * that switch exists at all. Killed, the note stays owed in the database.
 */
export function SendRecoveryGate() {
  const launchReady = useLaunchReady();
  const flagsResolved = useFeatureFlagsResolved();
  const enabled = useSendRecoveryGateEnabled();
  const consentSettled = useConsentSettled();
  const ready = launchReady && flagsResolved && consentSettled;
  const segments = useSegments();
  // Latest top-level segment for the async re-check, without re-running the
  // effect on every navigation — the gate decides once per launch.
  const topSegmentRef = useRef<string | undefined>(segments[0]);
  topSegmentRef.current = segments[0];

  const schemaReady = useOfflineSchemaReady();

  useEffect(() => {
    // Killed: stand down without spending the session guard.
    if (!enabled || announcedThisSession) {
      return;
    }

    const sharedInput = {
      ready,
      schemaReady,

      topSegment: topSegmentRef.current,
    } satisfies Omit<SendRecoveryInput, 'launchedByDeepLink' | 'onboardingSeen' | 'recoveredCount'>;

    // First pass with optimistic stand-ins for the values only readable
    // asynchronously. `wait` leaves the guard unset so the effect runs again
    // when its deps change.
    const preflight = decideSendRecovery({
      ...sharedInput,
      launchedByDeepLink: false,
      onboardingSeen: true,
      recoveredCount: 1,
    });
    if (preflight === 'wait') {
      return;
    }
    announcedThisSession = true;
    if (preflight === 'none') {
      return;
    }

    let cancelled = false;
    const interaction = scheduleIdleTask(() => {
      void (async () => {
        const db = getDatabaseHandle();
        // No handle means the schema-ready flag and the connection disagree, which
        // resolves itself on a later launch. The note is durable; nothing is lost.
        if (db === null) {
          return;
        }

        let recoveredCount: number | null = null;
        try {
          recoveredCount = await readDeadLetterRecoveryNotice(db);
        } catch (error) {
          reportHandledError(error, { tags: { source: 'offline-sync', op: 'read-recovery-notice' } });
          return;
        }
        if (cancelled || recoveredCount === null) {
          return;
        }

        // A custom-scheme deep link that resolves INTO a tab lands with
        // segments[0] === '(tabs)', so the segment guard alone misses it. The
        // cold-start launch URL is the reliable signal that the climber has
        // intent elsewhere; a plain launch returns null.
        let launchUrl: string | null = null;
        try {
          launchUrl = await Linking.getInitialURL();
        } catch {
          launchUrl = null;
        }
        if (cancelled || !getConsentSnapshot().settled) {
          return;
        }

        const onboardingSeen = await hasSeenOnboarding();
        if (cancelled || !getConsentSnapshot().settled) {
          return;
        }

        // Re-decide against the CURRENT route: a deep link may have arrived
        // while the reads were in flight, or QaTesterGate may have finished first
        // and put its prompt up (first to finish wins; see its segment list in
        // send-recovery-decision.ts).
        const decision = decideSendRecovery({
          ...sharedInput,
          topSegment: topSegmentRef.current,
          launchedByDeepLink: launchUrl !== null,
          onboardingSeen,
          recoveredCount,
        });
        // On top of the Climb later introduction it would be lost: the note stays for the next launch.
        if (decision !== 'show' || wasLaunchPromptShown('climbLaterIntro')) {
          return;
        }

        // Cleared before navigating, for the same reason the QA brief marks
        // itself seen before it pushes: a climber who dismisses the notice and
        // relaunches has already been told.
        try {
          await clearDeadLetterRecoveryNotice(db);
        } catch (error) {
          // Telling them twice is worse than not telling them at all here — the
          // sends are on the queue regardless — so a failed clear stops the push.
          reportHandledError(error, { tags: { source: 'offline-sync', op: 'clear-recovery-notice' } });
          return;
        }
        if (cancelled || !getConsentSnapshot().settled) {
          return;
        }

        track(SHARED_EVENTS.OfflineSendRecoveryShown, { recoveredCount });
        router.push({ pathname: '/send-recovery', params: { count: String(recoveredCount) } });
      })();
    });

    return () => {
      cancelled = true;
      interaction.cancel();
    };
  }, [ready, enabled, schemaReady]);

  return null;
}
