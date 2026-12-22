import { PARTNER_CLIMB_IMAGES_FLAG } from '@boardsesh/auth-protocol/partner-oauth';
import { createSystemServerFlag, type FlagEnvironment } from './system-server-flag';

/**
 * The `partner-climb-images` server flag (docs/operations/feature-flags.md,
 * docs/integrations/partner-api.md "Climb images"). While it is off, both tick
 * image routes on the partner API answer `404 not_found`, as if they did not
 * exist: `GET /v1/logbook/images`, which mints image URLs, and
 * `GET /v1/images/{token}.{ext}`, which serves them. The public Kilter preview
 * also omits its image and its JPEG route returns 404.
 *
 * One switch for the whole service, built like `developer-registration`:
 * PostHog evaluates it for the fixed id `system:partner-climb-images`, so turn
 * it on with a plain 100% release condition. `FEATURE_FLAG_OVERRIDES` naming it
 * decides first, on or off, in every environment. It fails closed: no PostHog
 * key, no answer or a flag PostHog does not have all read as off. Closing costs
 * partners their images for a minute; opening by accident would serve images
 * before the terms and the rollout are ready.
 */

export { PARTNER_CLIMB_IMAGES_FLAG };

const climbImagesFlag = createSystemServerFlag({
  flagKey: PARTNER_CLIMB_IMAGES_FLAG,
  logLabel: 'PartnerClimbImages',
  outageConsequence: 'partner climb images answer 404 until it answers',
});

/** Whether the climb image routes are served. Awaits PostHog (at most 1.5 s) when the cached answer is stale. Never throws. */
export function isPartnerClimbImagesEnabled(environment: FlagEnvironment = process.env): Promise<boolean> {
  return climbImagesFlag.isEnabled(environment);
}

export function __resetPartnerClimbImagesFlagForTests(): void {
  climbImagesFlag.resetForTests();
}
