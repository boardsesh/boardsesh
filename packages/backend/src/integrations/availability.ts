import { and, count, eq, ne } from 'drizzle-orm';
import { getStravaCredentialsSecret } from '@boardsesh/crypto';
import { integrationCredentials } from '@boardsesh/db/schema';
import { db } from '../db/client';
import type { ProviderName } from './registry';

export type IntegrationAvailability = {
  available: boolean;
  unavailableReason: 'not_configured' | 'not_enabled' | 'full' | null;
};

/** Availability for one climber, with the open athlete slots left (null when the integration is closed). */
export type IntegrationAdmission = IntegrationAvailability & { remainingSlots: number | null };

/** Thrown when the last athlete slot went to someone else before this connection landed. */
export class IntegrationCapacityError extends Error {
  constructor() {
    super('Integration beta is full');
    this.name = 'IntegrationCapacityError';
  }
}

/**
 * Athlete slots Strava gives the app today. Strava's dashboard self-upgrade
 * allows ten without review; set `STRAVA_ATHLETE_CAPACITY` on the backend when
 * Strava approves more. Always the actual allowance, never the hoped-for tier:
 * a connection past it fails on Strava's side after the climber authorised.
 */
export const DEFAULT_STRAVA_ATHLETE_CAPACITY = 10;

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
 * revocation: the Strava app credentials, the Strava token key and the enable
 * switch. It never needs NEXTAUTH_SECRET, BACKEND_PUBLIC_URL or the Aurora key.
 * Closed by default. Who may connect is decided by the athlete slots at
 * connect time; anyone holding a connection is admitted.
 */
export function getIntegrationWorkerAvailability(provider: ProviderName): IntegrationAvailability {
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
  return { available: true, unavailableReason: null };
}

/**
 * The backend's configuration check for connecting and the GraphQL surface:
 * everything the worker needs, plus NEXTAUTH_SECRET (OAuth handoff/state
 * signing) and BACKEND_PUBLIC_URL (the provider redirect URI). It does not
 * look at slots; `getIntegrationAdmission` does.
 */
export function getIntegrationAvailability(provider: ProviderName): IntegrationAvailability {
  const worker = getIntegrationWorkerAvailability(provider);
  if (worker.unavailableReason === 'not_configured') {
    return worker;
  }
  if (!process.env.BACKEND_PUBLIC_URL || !process.env.NEXTAUTH_SECRET) {
    return { available: false, unavailableReason: 'not_configured' };
  }
  return worker;
}

export function assertIntegrationAvailable(provider: ProviderName): void {
  if (!getIntegrationAvailability(provider).available) {
    throw new Error('Integration is not available');
  }
}

export function assertIntegrationWorkerAvailable(provider: ProviderName): void {
  if (!getIntegrationWorkerAvailability(provider).available) {
    throw new Error('Integration is not available');
  }
}

/** Independent stop switch; disconnect and webhook processing always remain available. */
export function isIntegrationExportEnabled(provider: ProviderName): boolean {
  return provider === 'strava' && process.env.STRAVA_EXPORTS_ENABLED === 'true';
}

/** Set this to the actual dashboard allowance, never the desired future tier. */
export function integrationAthleteCapacity(): number {
  const raw = process.env.STRAVA_ATHLETE_CAPACITY;
  if (!raw) {
    return DEFAULT_STRAVA_ATHLETE_CAPACITY;
  }
  const configured = Number(raw);
  // A typo must never read as unlimited; fall back to the smallest safe value.
  return Number.isSafeInteger(configured) && configured > 0 ? configured : 1;
}

/**
 * Whether this climber may connect now. A climber who already holds a slot
 * (any connection that was not revoked) stays admitted when the rest fill up.
 * Advisory: `upsertCredential` re-counts under the admission lock, so two
 * climbers racing for the last slot cannot both get it.
 */
export async function getIntegrationAdmission(
  userId: string,
  provider: ProviderName,
  database: Pick<typeof db, 'select'> = db,
): Promise<IntegrationAdmission> {
  const configured = getIntegrationAvailability(provider);
  if (!configured.available) {
    return { ...configured, remainingSlots: null };
  }
  const holdsSlot = and(eq(integrationCredentials.provider, provider), ne(integrationCredentials.status, 'revoked'));
  const [[usage], own] = await Promise.all([
    database.select({ total: count() }).from(integrationCredentials).where(holdsSlot),
    database
      .select({ id: integrationCredentials.id })
      .from(integrationCredentials)
      .where(and(holdsSlot, eq(integrationCredentials.userId, userId)))
      .limit(1),
  ]);
  const remainingSlots = Math.max(0, integrationAthleteCapacity() - (usage?.total ?? 0));
  if (own.length === 0 && remainingSlots === 0) {
    return { available: false, unavailableReason: 'full', remainingSlots: 0 };
  }
  return { available: true, unavailableReason: null, remainingSlots };
}
