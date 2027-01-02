/**
 * Environment configuration for encryption
 */

export const ENV_VAR_NAME = 'AURORA_CREDENTIALS_SECRET';
const DEFAULT_DEV_KEY = 'changeme-development-key';

/**
 * Get the encryption secret, with a development fallback.
 *
 * Keyed on NODE_ENV alone — the host-agnostic signal. `VERCEL_ENV === 'development'`
 * used to be OR'd in, but it is only ever set by the tracked
 * `packages/web/.env.local`, where NODE_ENV already says `development`, so it
 * added no case any host reaches (#4651).
 *
 * @throws Error if the secret is not set and this is not a dev run
 */
export function getEncryptionSecret(): string {
  const secret = process.env[ENV_VAR_NAME];

  if (secret) {
    return secret;
  }

  if (process.env.NODE_ENV === 'development') {
    return DEFAULT_DEV_KEY;
  }

  throw new Error(`${ENV_VAR_NAME} environment variable is not set`);
}

export const MOONBOARD_ENV_VAR_NAME = 'MOONBOARD_CREDENTIALS_SECRET';

/**
 * The public development value in packages/backend/.env.development. Accepted
 * only when NODE_ENV is 'development'; deployed hosts leave NODE_ENV unset or
 * set it to 'production', so a copied development file cannot key real data.
 */
export const MOONBOARD_DEV_KEY = 'dev-moonboard-credentials-key-change-me';

/**
 * Get the secret for MoonBoard account credentials.
 *
 * Fails closed: there is no fallback to the shared key and no generated
 * development default. A value equal to the shared key (or the shared key's
 * development default) is rejected, so a copy-paste of the shared key cannot
 * slip through. Leading or trailing whitespace is rejected so the backend and
 * the companion worker cannot derive different keys from one stored value.
 *
 * @throws Error if the secret is missing, empty, padded with whitespace, equal
 * to the shared key, or the public development value outside development
 */
export function getMoonBoardCredentialsSecret(): string {
  const secret = process.env[MOONBOARD_ENV_VAR_NAME];

  if (!secret || secret.trim().length === 0) {
    throw new Error(`${MOONBOARD_ENV_VAR_NAME} environment variable is not set`);
  }

  if (secret !== secret.trim()) {
    throw new Error(`${MOONBOARD_ENV_VAR_NAME} must not start or end with whitespace`);
  }

  if (secret === process.env[ENV_VAR_NAME] || secret === DEFAULT_DEV_KEY) {
    throw new Error(`${MOONBOARD_ENV_VAR_NAME} must differ from ${ENV_VAR_NAME}`);
  }

  if (secret === MOONBOARD_DEV_KEY && process.env.NODE_ENV !== 'development') {
    throw new Error(`${MOONBOARD_ENV_VAR_NAME} is the public development value; set a real key outside development`);
  }

  return secret;
}

export const STRAVA_ENV_VAR_NAME = 'STRAVA_CREDENTIALS_SECRET';

/**
 * The public development value in packages/backend/.env.development. Accepted
 * only when NODE_ENV is 'development', like {@link MOONBOARD_DEV_KEY}.
 */
export const STRAVA_DEV_KEY = 'dev-strava-credentials-key-change-me';

/**
 * Get the secret for stored Strava OAuth tokens.
 *
 * Same fail-closed rules as {@link getMoonBoardCredentialsSecret}: no fallback
 * to any other key, no whitespace padding, and it must differ from the shared
 * (Aurora) key, the MoonBoard key and both of their development values. The
 * homelab `maintenance-delivery` worker reads Strava tokens with it alone, so
 * it never needs the Aurora key.
 *
 * @throws Error if the secret is missing, empty, padded with whitespace, equal
 * to another credential key, or the public development value outside development
 */
export function getStravaCredentialsSecret(): string {
  const secret = process.env[STRAVA_ENV_VAR_NAME];

  if (!secret || secret.trim().length === 0) {
    throw new Error(`${STRAVA_ENV_VAR_NAME} environment variable is not set`);
  }

  if (secret !== secret.trim()) {
    throw new Error(`${STRAVA_ENV_VAR_NAME} must not start or end with whitespace`);
  }

  if (secret === process.env[ENV_VAR_NAME] || secret === DEFAULT_DEV_KEY) {
    throw new Error(`${STRAVA_ENV_VAR_NAME} must differ from ${ENV_VAR_NAME}`);
  }

  if (secret === process.env[MOONBOARD_ENV_VAR_NAME] || secret === MOONBOARD_DEV_KEY) {
    throw new Error(`${STRAVA_ENV_VAR_NAME} must differ from ${MOONBOARD_ENV_VAR_NAME}`);
  }

  if (secret === STRAVA_DEV_KEY && process.env.NODE_ENV !== 'development') {
    throw new Error(`${STRAVA_ENV_VAR_NAME} is the public development value; set a real key outside development`);
  }

  return secret;
}

export const GYM_WIFI_ENV_VAR_NAME = 'GYM_WIFI_SECRET';

/**
 * The public development value in packages/backend/.env.development. Accepted
 * only when NODE_ENV is 'development', like {@link MOONBOARD_DEV_KEY}.
 */
export const GYM_WIFI_DEV_KEY = 'dev-gym-wifi-key-change-me';

/** The keys this package knows: no stored secret may share one with another kind. */
const OTHER_KEYS = [
  { name: ENV_VAR_NAME, devKey: DEFAULT_DEV_KEY },
  { name: MOONBOARD_ENV_VAR_NAME, devKey: MOONBOARD_DEV_KEY },
  { name: STRAVA_ENV_VAR_NAME, devKey: STRAVA_DEV_KEY },
] as const;

/**
 * Get the secret for stored guest Wi-Fi passwords of gyms.
 *
 * Same fail-closed rules as {@link getStravaCredentialsSecret}: no fallback to
 * any other key, no whitespace padding, and it must differ from every other key
 * above and from all of their development values.
 *
 * @throws Error if the secret is missing, empty, padded with whitespace, equal
 * to another credential key, or the public development value outside development
 */
export function getGymWifiSecret(): string {
  const secret = process.env[GYM_WIFI_ENV_VAR_NAME];

  if (!secret || secret.trim().length === 0) {
    throw new Error(`${GYM_WIFI_ENV_VAR_NAME} environment variable is not set`);
  }

  if (secret !== secret.trim()) {
    throw new Error(`${GYM_WIFI_ENV_VAR_NAME} must not start or end with whitespace`);
  }

  for (const { name, devKey } of OTHER_KEYS) {
    if (secret === process.env[name] || secret === devKey) {
      throw new Error(`${GYM_WIFI_ENV_VAR_NAME} must differ from ${name}`);
    }
  }

  if (secret === GYM_WIFI_DEV_KEY && process.env.NODE_ENV !== 'development') {
    throw new Error(`${GYM_WIFI_ENV_VAR_NAME} is the public development value; set a real key outside development`);
  }

  return secret;
}
