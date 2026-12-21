import { useFeatureFlag } from './feature-flag-context';

// The connectivity kill switches (#4862, docs/data/offline-sync.md), re-exported from feature-flags-provider.tsx.

/**
 * Kill switch for backend outage detection (issue #4862). A KILL switch, and the
 * direction is the whole point: PostHog flags resolve asynchronously, so a
 * positive flag reads as OFF for the first frames of a cold open — which here
 * would mean the app spends the start of every launch unable to tell an outage
 * from a working server. Missing/undefined therefore reads as ON, and setting
 * the flag to `false` in PostHog turns the probe and the fail-fast path off
 * fleet-wide without a store release.
 *
 * Turning it off does NOT strand queued work: the drainer is never gated on
 * this, and the store keeps its device-level offline signal either way. It only
 * stops the app CONCLUDING that our server is down.
 */
export function useBackendOutageDetectionEnabled(): boolean {
  return useFeatureFlag('backend-outage-detection') !== false;
}

/**
 * The 20 s interactive GraphQL deadline (#4862). Same kill-switch shape as the
 * outage detection above — shipped on, and only an explicit `false` turns it
 * off — but a separate flag, because a device on a marginal link (3G, a gym
 * basement) can legitimately see >20 s responses while the server is healthy,
 * and the escape hatch for that must not also disable outage detection.
 */
export function useInteractiveRequestDeadlineEnabled(): boolean {
  return useFeatureFlag('interactive-request-deadline') !== false;
}
