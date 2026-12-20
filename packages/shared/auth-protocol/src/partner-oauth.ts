/**
 * The partner OAuth issuer: the backend serves it on api.boardsesh.com, and
 * the www consent and sign-in pages send the browser back to its routes. The
 * one copy, so the two cannot drift.
 */
export const PARTNER_OAUTH_ISSUER = 'https://api.boardsesh.com/api/auth';

/** Hosted gym tools use their own audience; training-app credentials cannot use it. */
export const GYM_MCP_RESOURCE = 'https://api.boardsesh.com/mcp/gyms';
export const GYM_MCP_DEFAULT_SCOPES = ['gyms:read', 'gyms:write', 'gyms:access:write', 'offline_access'] as const;
/** Administrative repair requires a separate, explicit consent grant. */
export const GYM_MCP_ADMIN_SCOPES = ['gyms:admin:read', 'gyms:admin:write'] as const;
export const GYM_MCP_SCOPES = [...GYM_MCP_DEFAULT_SCOPES, ...GYM_MCP_ADMIN_SCOPES] as const;
export const GYM_MCP_MODES = ['off', 'pilot', 'on'] as const;
export type GymMcpMode = (typeof GYM_MCP_MODES)[number];

export function parseGymMcpMode(rawMode: string | undefined): GymMcpMode {
  const candidate = rawMode?.trim().toLowerCase();
  return GYM_MCP_MODES.find((mode) => mode === candidate) ?? 'off';
}

/**
 * The developer terms a registration accepts (www `/developers/terms`). The
 * console sends it with every new app and the backend refuses any other value,
 * then records it on the app's policy row with the time.
 *
 * Published 2026-11-17 (#6981 F18); the "Climb images" section and the
 * re-accept clause were approved 2026-12-07. Change it to the approval date
 * whenever the text changes: a new value makes the next registration accept the new text.
 * A new version also needs every existing app to re-accept it in the console
 * (`acceptOAuthClientTerms`); until then the app's accepted version is not current.
 */
export const PARTNER_DEVELOPER_TERMS_VERSION = '2026-12-07';

/**
 * Terms the owner has not approved yet: a version ending in `-draft`. No app
 * registers against them or accepts them, and the console asks for neither.
 */
export function isDraftDeveloperTermsVersion(termsVersion: string): boolean {
  return termsVersion.endsWith('-draft');
}

/**
 * Whether the terms an app accepted cover the current ones. Versions are ISO
 * dates, so they compare as strings: the current version or a later one does
 * (a later one is what an app keeps after a deployment rolls back).
 */
export function developerTermsVersionCovers(acceptedTermsVersion: string | null, currentTermsVersion: string): boolean {
  return acceptedTermsVersion !== null && acceptedTermsVersion >= currentTermsVersion;
}

/**
 * The developer terms an app must have accepted before the climb image API
 * (`GET /v1/logbook/images` and the image URLs it mints) serves it: the first
 * version whose text has the "Climb images" section. An app whose accepted
 * `oauth_app_policy.terms_version` is this date or later passes; dates compare
 * as ISO `YYYY-MM-DD` strings.
 *
 * The owner approved that text on 2026-12-07, the date
 * `PARTNER_DEVELOPER_TERMS_VERSION` moves to when #8441 ships. Until an app
 * has accepted it (at registration, or in the console), the app gets
 * `403 terms_required`, so no image leaves the API under terms that do not
 * mention it. `null` would refuse every app.
 */
export const PARTNER_IMAGE_TERMS_VERSION: string | null = '2026-12-07';

/**
 * The backend's whole-service switch for the climb image API
 * (`services/partner-climb-images-flag.ts`). Off, both image routes answer
 * `404 not_found` as if they did not exist. Here, like
 * `PARTNER_REGISTRATION_FLAG`, so the partner e2e stack can force it by name
 * without importing backend code.
 */
export const PARTNER_CLIMB_IMAGES_FLAG = 'partner-climb-images';

/**
 * Machine-readable `error` codes the consent routes answer with, beside a
 * readable `error_description`. The consent pages switch on these, never on
 * the text.
 */
export const PARTNER_CONSENT_ERRORS = {
  /** 401. No www session, or one whose sign-in cannot approve an app: sign in again. */
  loginRequired: 'login_required',
  /** 403. The request did not come from the Boardsesh website. */
  crossSite: 'invalid_request',
  /**
   * 400. This consent link cannot be answered any more: already answered,
   * expired, shown to another climber or another sign-in, or the climber
   * disconnected the app since. The app must start again.
   */
  linkSpent: 'link_spent',
  /** 403. The app is suspended or gone; nobody can connect it now. */
  appSuspended: 'app_suspended',
} as const;

export type PartnerConsentError = (typeof PARTNER_CONSENT_ERRORS)[keyof typeof PARTNER_CONSENT_ERRORS];

/**
 * The `extensions.reason` of a developer console change the backend refused
 * because the developer's sign-in is older than
 * `PARTNER_APP_CHANGE_SIGN_IN_MAX_AGE_SECONDS` (or its age is unknown). The
 * code is `FORBIDDEN`; the console switches on this reason, signs the developer
 * in again and brings them back to retry.
 */
export const PARTNER_CONSOLE_RECENT_SIGN_IN_REQUIRED = 'RECENT_SIGN_IN_REQUIRED';

/**
 * The PostHog flag that says who may use the developer console. www asks it
 * before it renders `/developers/apps`; the backend asks it again before every
 * console operation and refuses anyone it does not name (`NOT_ALLOWLISTED`).
 * One key for both, so the page and the operations cannot disagree on who is
 * invited. Evaluated for the account's `users.id`.
 */
export const PARTNER_DEVELOPER_CONSOLE_FLAG = 'developer-console';

/**
 * The PostHog flag that pauses new app registration in `open` mode. Only the
 * backend asks it (`services/partner-registration-flag.ts`), for the fixed id
 * `system:developer-registration`. It lives here so the partner e2e stack can
 * force it on by name without importing backend code.
 */
export const PARTNER_REGISTRATION_FLAG = 'developer-registration';

/**
 * The `extensions.reason` of a console operation the backend could not check:
 * PostHog did not answer the `developer-console` question (down, slow, or the
 * flag missing). The code is `SERVICE_UNAVAILABLE`. The console says it could
 * not check the invite and offers a retry, rather than calling the developer
 * uninvited.
 */
export const PARTNER_CONSOLE_ALLOWLIST_UNAVAILABLE = 'ALLOWLIST_UNAVAILABLE';

/**
 * The `extensions.reason` of a new app registration, or a request for a
 * developer email proof, refused while new registration is paused (the
 * `developer-registration` server flag is off, or PostHog cannot say). The code
 * is `SERVICE_UNAVAILABLE`. Everything else in the console keeps working, so
 * the console says registration is paused and the developer's apps carry on.
 */
export const PARTNER_CONSOLE_REGISTRATION_PAUSED = 'REGISTRATION_PAUSED';

/**
 * The `extensions.reason` of every console operation refused because Boardsesh
 * banned the developer's account. The code is `FORBIDDEN`. The ban also
 * suspended the developer's apps.
 */
export const PARTNER_CONSOLE_DEVELOPER_BANNED = 'DEVELOPER_BANNED';

/**
 * The `extensions.reason` of a new app refused because the account registered
 * too many apps in the rolling window, deleted ones included. The code is
 * `BAD_USER_INPUT`.
 */
export const PARTNER_CONSOLE_REGISTRATION_LIMIT_REACHED = 'REGISTRATION_LIMIT_REACHED';

/**
 * The `extensions.reason` of an app or publisher name refused for being too
 * close to a name Boardsesh protects. The code is `BAD_USER_INPUT`, and
 * `extensions.field` is `name` or `publisherName`. The console never names the
 * protected name: a lookalike may not be what its author meant.
 */
export const PARTNER_CONSOLE_NAME_RESERVED = 'NAME_RESERVED';

/**
 * The `extensions.reason` of a developer proof email refused because sending is
 * paused for the hour: the hourly ceiling for everyone, or the limit for the
 * caller's network or email domain. The code is `SERVICE_UNAVAILABLE`; the
 * console says to try again in an hour.
 */
export const PARTNER_CONSOLE_EMAIL_PROOF_PAUSED = 'EMAIL_PROOF_PAUSED';

/**
 * The `extensions.reason` of a developer proof email refused because the
 * inbox it goes to had its confirmation emails for the day, through other
 * spellings of the address (`+tags`, Gmail dots). The code is
 * `BAD_USER_INPUT`; the console says so and points to support.
 */
export const PARTNER_CONSOLE_EMAIL_INBOX_LIMIT = 'EMAIL_INBOX_LIMIT';

/**
 * The `extensions.reason` of a developer proof email that cannot be sent at
 * all right now (a server configuration fault). The code is
 * `SERVICE_UNAVAILABLE`; the console says to try again later or write to support.
 */
export const PARTNER_CONSOLE_EMAIL_PROOF_UNAVAILABLE = 'EMAIL_PROOF_UNAVAILABLE';

/**
 * The `extensions.reason` of an edit refused because the stored app breaks the
 * managed policy (set up by Boardsesh, or by an older release). The code is
 * `FORBIDDEN`; the console points the developer to support.
 */
export const PARTNER_CONSOLE_APP_NOT_MANAGED = 'APP_NOT_MANAGED';

/**
 * Where developers write about their apps. The developer docs state the same
 * address (`SUPPORT_EMAIL` in `@boardsesh/developer-docs`, checked against this).
 */
export const PARTNER_SUPPORT_EMAIL = 'support@boardsesh.com';
