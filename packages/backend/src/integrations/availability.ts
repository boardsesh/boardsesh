import type { ProviderName } from './registry';

export type IntegrationAvailability = {
  available: boolean;
  unavailableReason: 'not_configured' | 'not_enabled' | 'not_invited' | null;
};

/** Closed by default until the app and the approved pilot are configured. */
export function getIntegrationAvailability(userId: string, provider: ProviderName): IntegrationAvailability {
  if (
    provider !== 'strava' ||
    !process.env.STRAVA_CLIENT_ID ||
    !process.env.STRAVA_CLIENT_SECRET ||
    (!process.env.AURORA_CREDENTIALS_SECRET && process.env.NODE_ENV !== 'development') ||
    !process.env.BACKEND_PUBLIC_URL ||
    !process.env.NEXTAUTH_SECRET
  )
    return { available: false, unavailableReason: 'not_configured' };
  if (process.env.STRAVA_INTEGRATION_ENABLED !== 'true') {
    return { available: false, unavailableReason: 'not_enabled' };
  }
  const invited = (process.env.STRAVA_ALLOWED_USER_IDS ?? '').split(',').map((entry) => entry.trim());
  if (!invited.includes(userId) && !invited.includes('*')) {
    return { available: false, unavailableReason: 'not_invited' };
  }
  return { available: true, unavailableReason: null };
}

export function assertIntegrationAvailable(userId: string, provider: ProviderName): void {
  if (!getIntegrationAvailability(userId, provider).available) throw new Error('Integration is not available');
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
