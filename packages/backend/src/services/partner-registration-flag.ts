import { FEATURE_FLAG_OVERRIDES_ENV, parseFeatureFlagOverrides } from '@boardsesh/analytics';
import { PARTNER_REGISTRATION_FLAG } from '@boardsesh/auth-protocol/partner-oauth';
import { parsePartnerOAuthMode, type PartnerOAuthMode } from '@boardsesh/auth-protocol/partner-oauth-mode';
import { logger } from '../utils/logger';
import {
  createSystemServerFlag,
  type FlagEnvironment,
  type SystemServerFlagResolution,
  type SystemServerFlagSource,
} from './system-server-flag';

/**
 * The switch for new partner app registration (docs/integrations/integration-platform.md,
 * "Pausing registration and banning a developer"). On means open. It gates two
 * developer console operations only: registering a new app and asking for a
 * developer email proof. Listing, editing, rotating and deleting apps, webhook
 * settings, consent, the token endpoint and `/v1` never read it, so a pause
 * stops new developers and new apps while every existing app keeps working.
 *
 * `open` mode: one answer for the whole service, `createSystemServerFlag` in
 * system-server-flag.ts. `FEATURE_FLAG_OVERRIDES` naming the flag decides
 * first, in every environment (`developer-registration=false` is the kill
 * switch that needs a deploy; `developer-registration` forces it on).
 * Otherwise PostHog's answer for the fixed id `system:developer-registration`,
 * kept 60 s per replica, so turning the flag off in PostHog pauses
 * registration within a minute, with nothing to deploy.
 *
 * It fails closed, like every server gate (docs/operations/feature-flags.md):
 * `open` registration exists for strangers, and a pause is what the owner
 * reaches for when strangers misbehave, so an unreachable PostHog must not
 * reopen it. What closing costs is small: nobody registers a new app until
 * PostHog answers again, and the console says registration is paused. A pause
 * nobody chose (the flag missing, no PostHog key, a bad host, no answer) logs
 * an error at most once an hour per replica, so it does not go unnoticed; a
 * deliberate off (PostHog's own answer, or the override) logs nothing.
 *
 * `allowlist` mode: the `developer-console` invitation already decides who
 * registers, so PostHog is not asked and a missing flag changes nothing. Only an
 * explicit `developer-registration=false` override pauses it there too.
 *
 * In `services/` beside the other system flags, and outside `auth/partner/`,
 * so boot can log its state without loading anything partner OAuth needs.
 */

export { PARTNER_REGISTRATION_FLAG };

/** At most one error line per replica per hour for a pause nobody chose. */
export const PARTNER_REGISTRATION_ACCIDENTAL_PAUSE_LOG_INTERVAL_MS = 60 * 60 * 1000;

const registrationFlag = createSystemServerFlag({
  flagKey: PARTNER_REGISTRATION_FLAG,
  logLabel: 'PartnerRegistration',
  outageConsequence: 'new app registration stays paused until it answers',
});

/** Why a pause nobody chose happened. Null for a deliberate answer. */
const ACCIDENTAL_PAUSE_CAUSES: Readonly<Record<SystemServerFlagSource, string | null>> = {
  override: null,
  posthog: null,
  carried: null,
  'flag-missing': `PostHog has no ${PARTNER_REGISTRATION_FLAG} flag in this project (create it with a 100% release condition)`,
  'no-api-key': 'the backend has no PostHog project key (POSTHOG_PROJECT_KEY)',
  'invalid-host': 'POSTHOG_HOST is not an https URL',
  'no-answer': 'PostHog did not answer for more than a minute',
};

let lastAccidentalPauseLogAt: number | null = null;

function noteAccidentalPause(source: SystemServerFlagSource, now = Date.now()): void {
  const cause = ACCIDENTAL_PAUSE_CAUSES[source];
  if (!cause) {
    return;
  }
  if (
    lastAccidentalPauseLogAt !== null &&
    now - lastAccidentalPauseLogAt < PARTNER_REGISTRATION_ACCIDENTAL_PAUSE_LOG_INTERVAL_MS
  ) {
    return;
  }
  lastAccidentalPauseLogAt = now;
  // The cause and the source only: never a key, a host or an account. The
  // `Error` is what lets the Sentry transport forward it (docs/backend/logging.md).
  logger.error(`[PartnerRegistration] New app registration reads as paused in open mode because ${cause}`, {
    source,
    error: new Error(`Partner registration paused without a decision (${source})`),
  });
}

/** The resolved answer and its source, for `mode`. In `allowlist` only the override can say no. */
export async function resolvePartnerRegistration(
  mode: PartnerOAuthMode,
  environment: FlagEnvironment = process.env,
): Promise<SystemServerFlagResolution> {
  if (mode === 'open') {
    return registrationFlag.resolve(environment);
  }
  const override = parseFeatureFlagOverrides(environment[FEATURE_FLAG_OVERRIDES_ENV])[PARTNER_REGISTRATION_FLAG];
  return override === false ? { enabled: false, source: 'override' } : { enabled: true, source: 'override' };
}

/** Whether a new app, or a new developer email proof, may be asked for. Never throws. */
export async function isPartnerRegistrationOpen(
  mode: PartnerOAuthMode,
  environment: FlagEnvironment = process.env,
): Promise<boolean> {
  const { enabled, source } = await resolvePartnerRegistration(mode, environment);
  if (!enabled && mode === 'open') {
    noteAccidentalPause(source);
  }
  return enabled;
}

/**
 * One line at boot with the state registration starts in. In `open` it asks
 * PostHog (at most 1.5 s) and logs an error too when the pause is accidental.
 * Never throws.
 */
export async function logPartnerRegistrationStateAtBoot(environment: FlagEnvironment = process.env): Promise<void> {
  try {
    const mode = parsePartnerOAuthMode(environment.PARTNER_OAUTH_MODE);
    if (mode === 'off' || mode === 'hold') {
      return;
    }
    const { enabled, source } = await resolvePartnerRegistration(mode, environment);
    logger.info(
      `[PartnerRegistration] At boot, new app registration is ${enabled ? 'open' : 'paused'} (mode ${mode}, from ${mode === 'open' ? source : 'the invite list and overrides'})`,
    );
    if (!enabled && mode === 'open') {
      noteAccidentalPause(source);
    }
  } catch (error) {
    logger.error('[PartnerRegistration] Could not read the registration state at boot', {
      errorName: error instanceof Error ? error.name : 'unknown',
    });
  }
}

export function __resetPartnerRegistrationFlagForTests(): void {
  registrationFlag.resetForTests();
  lastAccidentalPauseLogAt = null;
}
