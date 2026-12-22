import 'server-only';
import { GYM_FINDER_V2_WEB_FLAG } from '@/app/flags';
import {
  getServerFeatureFlagResolution,
  type ServerFeatureFlagReason,
} from '@/app/lib/feature-flags/server-feature-flag';

export type GymFinderV2Decision = {
  /** Render the full-viewport map instead of today's list page. */
  enabled: boolean;
  /**
   * The answer came from the override or from PostHog itself, so the page it
   * picked may fill the shared edge cache. A fallback (PostHog down, no key,
   * a missing flag) must never become a shared page.
   */
  shareable: boolean;
};

const DECIDED_REASONS: ReadonlySet<ServerFeatureFlagReason> = new Set([
  'override',
  'posthog-enabled',
  'posthog-disabled',
]);

/**
 * Whether `/gyms` renders the full-viewport gym map (`gym-finder-v2-web`).
 *
 * Asked per visitor with `allowAnonymous: true`: testers are targeted by
 * `distinct_id` during the QA rollout, and every signed-out visitor shares one
 * answer, so the edge-cached page is the same for all of them. Fails closed: a
 * throw, a timeout or a missing flag renders today's page and keeps it off the
 * shared cache.
 */
export async function resolveGymFinderV2Web(distinctId: string | null): Promise<GymFinderV2Decision> {
  try {
    const resolution = await getServerFeatureFlagResolution(GYM_FINDER_V2_WEB_FLAG, {
      distinctId,
      allowAnonymous: true,
    });
    return { enabled: resolution.enabled, shareable: DECIDED_REASONS.has(resolution.reason) };
  } catch (error) {
    console.error('gym-finder-v2-web flag read failed:', error);
    return { enabled: false, shareable: false };
  }
}
