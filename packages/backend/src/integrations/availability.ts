import { getStravaCredentialsSecret } from '@boardsesh/crypto';
import type { ProviderName } from './registry';

export type IntegrationAvailability = {
  available: boolean;
  unavailableReason: 'not_configured' | 'not_enabled' | 'not_invited' | null;
};

function hasStravaCredentialsSecret(): boolean {
  try {
    getStravaCredentialsSecret();
    return true;
  } catch {
    return false;
  }
}

/**
 * What the `maintenance-delivery` worker needs to upload activities and check
 * revocation: the Strava app credentials, the Strava token key, the enable
 * switch and the pilot allowlist. It never needs NEXTAUTH_SECRET,
 * BACKEND_PUBLIC_URL or the Aurora key. Closed by default.
 */
export function getIntegrationWorkerAvailability(userId: string, provider: ProviderName): IntegrationAvailability {
  if (
    provider !== 'strava' ||
    !process.env.STRAVA_CLIENT_ID ||
    !process.env.STRAVA_CLIENT_SECRET ||
    !hasStravaCredentialsSecret()
  ) {
    return { available: false, unavailableReason: 'not_configured' };
  }
  if (process.env.STRAVA_INTEGRATION_ENABLED !== 'true') {
    return { available: false, unavailableReason: 'not_enabled' };
  }
  const invited = (process.env.STRAVA_ALLOWED_USER_IDS ?? '').split(',').map((entry) => entry.trim());
  if (!invited.includes(userId) && !invited.includes('*')) {
    return { available: false, unavailableReason: 'not_invited' };
  }
  return { available: true, unavailableReason: null };
}

/**
 * The backend's check for connecting and the GraphQL surface: everything the
 * worker needs, plus NEXTAUTH_SECRET (OAuth handoff/state signing) and
 * BACKEND_PUBLIC_URL (the provider redirect URI). Closed by default until the
 * app and the approved pilot are configured.
 */
export function getIntegrationAvailability(userId: string, provider: ProviderName): IntegrationAvailability {
  const worker = getIntegrationWorkerAvailability(userId, provider);
  if (worker.unavailableReason === 'not_configured') {
    return worker;
  }
  if (!process.env.BACKEND_PUBLIC_URL || !process.env.NEXTAUTH_SECRET) {
    return { available: false, unavailableReason: 'not_configured' };
  }
  return worker;
}

export function assertIntegrationAvailable(userId: string, provider: ProviderName): void {
  if (!getIntegrationAvailability(userId, provider).available) {
    throw new Error('Integration is not available');
  }
}

export function assertIntegrationWorkerAvailable(userId: string, provider: ProviderName): void {
  if (!getIntegrationWorkerAvailability(userId, provider).available) {
    throw new Error('Integration is not available');
  }
}

/** Independent stop switch; disconnect and webhook processing always remain available. */
export function isIntegrationExportEnabled(provider: ProviderName): boolean {
  return provider === 'strava' && process.env.STRAVA_EXPORTS_ENABLED === 'true';
}

/** Set this to the actual dashboard allowance, never the desired future tier. */
export function integrationAthleteCapacity(): number {
  const configured = Number(process.env.STRAVA_ATHLETE_CAPACITY ?? '1');
  return Number.isSafeInteger(configured) && configured > 0 ? configured : 1;
}
