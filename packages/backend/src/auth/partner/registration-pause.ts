import { FEATURE_FLAG_OVERRIDES_ENV, parseFeatureFlagOverrides } from '@boardsesh/analytics';
import { createSystemServerFlag, type FlagEnvironment } from '../../services/system-server-flag';
import type { PartnerOAuthMode } from './mode';

/**
 * The switch for new app registration (docs/integrations/integration-platform.md,
 * "Pausing registration and banning a developer"). On means open. It gates two
 * console operations only: registering a new app and asking for a developer
 * email proof. Listing, editing, rotating and deleting apps, webhook settings,
 * consent, the token endpoint and `/v1` never read it, so a pause stops new
 * developers and new apps while every existing app keeps working.
 *
 * `open` mode: one answer for the whole service, `createSystemServerFlag` in
 * services/system-server-flag.ts. `FEATURE_FLAG_OVERRIDES` naming the flag
 * decides first, in every environment (`developer-registration=false` is the
 * kill switch that needs a deploy; `developer-registration` forces it on).
 * Otherwise PostHog's answer for the fixed id `system:developer-registration`,
 * kept 60 s per replica, so turning the flag off in PostHog pauses registration
 * within a minute, with nothing to deploy. A flag PostHog does not have, and
 * PostHog not answering for more than one interval, both read as off.
 *
 * It fails closed, like every server gate (docs/operations/feature-flags.md):
 * `open` registration exists for strangers, and a pause is what the owner
 * reaches for when strangers misbehave, so an unreachable PostHog must not
 * reopen it. What closing costs is small: nobody registers a new app until
 * PostHog answers again, and the console says registration is paused.
 *
 * `allowlist` mode: the `developer-console` invitation already decides who
 * registers, so PostHog is not asked and a missing flag changes nothing. Only an
 * explicit `developer-registration=false` override pauses it there too.
 */

export const PARTNER_REGISTRATION_FLAG = 'developer-registration';

const registrationFlag = createSystemServerFlag({
  flagKey: PARTNER_REGISTRATION_FLAG,
  logLabel: 'PartnerRegistration',
  outageConsequence: 'new app registration stays paused until it answers',
});

/** Whether a new app, or a new developer email proof, may be asked for. Never throws. */
export async function isPartnerRegistrationOpen(
  mode: PartnerOAuthMode,
  environment: FlagEnvironment = process.env,
): Promise<boolean> {
  if (mode === 'open') return registrationFlag.isEnabled(environment);
  return parseFeatureFlagOverrides(environment[FEATURE_FLAG_OVERRIDES_ENV])[PARTNER_REGISTRATION_FLAG] !== false;
}

export function __resetPartnerRegistrationFlagForTests(): void {
  registrationFlag.resetForTests();
}
