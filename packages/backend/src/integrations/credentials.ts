// Encrypted credentials. Every token use is tied to the current connection,
// so disconnect/reconnect cannot revive a queued upload's old authorization.
import { randomUUID } from 'node:crypto';
import { and, count, eq, ne, sql } from 'drizzle-orm';
import { db } from '../db/client';
import { integrationCredentials } from '@boardsesh/db/schema';
// Tokens use STRAVA_CREDENTIALS_SECRET, never the Aurora key, so the delivery
// worker can refresh and revoke them without holding Aurora credentials.
// A second provider must get its own key before it stores tokens here.
import { encryptStravaCredential, decryptStravaCredential } from '@boardsesh/crypto';
import { getProvider, type ProviderName } from './registry';
import { IntegrationHttpError } from './strava';
import { assertIntegrationAvailable, IntegrationCapacityError, integrationAthleteCapacity } from './availability';
import type { ProviderTokens } from './types';
import type { BackgroundJobContext } from '../workers/families/types';
import { logger } from '../utils/logger';
import { redactIntegrationExports } from './redaction';

export type IntegrationCredentialRow = typeof integrationCredentials.$inferSelect;
const TOKEN_REFRESH_LEEWAY_MS = 5 * 60 * 1000;

function isTokenFresh(row: IntegrationCredentialRow): boolean {
  return !!row.tokenExpiresAt && row.tokenExpiresAt.getTime() >= Date.now() + TOKEN_REFRESH_LEEWAY_MS;
}

export async function upsertCredential(
  userId: string,
  provider: ProviderName,
  tokens: ProviderTokens,
  options: { autoSyncOnConnect?: boolean } = {},
): Promise<void> {
  assertIntegrationAvailable(provider);
  if (!tokens.externalAccountId) {
    throw new Error('Integration account identity is missing');
  }
  await db.transaction(async (transaction) => {
    // Admission is shared by every backend replica. Counting outside this lock
    // would let two OAuth callbacks spend the last approved slot.
    await transaction.execute(sql`SELECT pg_advisory_xact_lock(hashtext('strava-integration-admission'))`);
    const [existing] = await transaction
      .select()
      .from(integrationCredentials)
      .where(and(eq(integrationCredentials.userId, userId), eq(integrationCredentials.provider, provider)))
      .limit(1)
      .for('update');
    if (existing?.status === 'disconnecting' && existing.updatedAt.getTime() > Date.now() - 60_000) {
      throw new Error('Integration disconnect is still in progress');
    }
    if (existing?.encryptedAccessToken && existing.externalAccountId !== tokens.externalAccountId) {
      throw new Error('Disconnect the linked account before switching athletes');
    }
    const [otherAccount] = await transaction
      .select({ id: integrationCredentials.id })
      .from(integrationCredentials)
      .where(
        and(
          eq(integrationCredentials.provider, provider),
          eq(integrationCredentials.externalAccountId, tokens.externalAccountId),
          ne(integrationCredentials.userId, userId),
          ne(integrationCredentials.status, 'revoked'),
        ),
      )
      .limit(1);
    if (otherAccount) {
      throw new Error('This athlete is already connected to another account');
    }
    // A new coupling: no row yet, or one left behind by a disconnect.
    const newConnection = !existing || existing.status === 'revoked';
    if (newConnection) {
      const [usage] = await transaction
        .select({ total: count() })
        .from(integrationCredentials)
        .where(and(eq(integrationCredentials.provider, provider), ne(integrationCredentials.status, 'revoked')));
      if (usage.total >= integrationAthleteCapacity()) {
        throw new IntegrationCapacityError();
      }
    }
    // A stuck disconnect (tokens already erased) is a fresh coupling too; it
    // already holds its slot, so it was not counted above.
    const freshCoupling = newConnection || (existing.status === 'disconnecting' && !existing.encryptedAccessToken);
    // Automatic uploads start on for a fresh coupling only when the client
    // told the climber so before they authorised (autoSyncOnConnect; older
    // app builds still say uploads start off). Reconnecting an expired or
    // failed connection keeps their choice.
    const autoSyncEnabled = freshCoupling
      ? options.autoSyncOnConnect === true
      : !!(existing?.autoSyncEnabled && existing.autoSyncEnabledAt);
    const credentials = {
      userId,
      provider,
      encryptedAccessToken: encryptStravaCredential(tokens.accessToken),
      encryptedRefreshToken: encryptStravaCredential(tokens.refreshToken),
      tokenExpiresAt: tokens.expiresAt,
      externalAccountId: tokens.externalAccountId,
      externalAccountName: tokens.externalAccountName,
      scopes: tokens.scopes,
      connectionGeneration: randomUUID(),
      status: 'active',
      lastError: null,
      updatedAt: new Date(),
      autoSyncEnabled,
      autoSyncEnabledAt: autoSyncEnabled ? new Date() : null,
    };
    await transaction
      .insert(integrationCredentials)
      .values(credentials)
      .onConflictDoUpdate({
        target: [integrationCredentials.userId, integrationCredentials.provider],
        set: credentials,
      });
  });
}

function requireCurrentConnection(
  current: IntegrationCredentialRow | undefined,
  expected: IntegrationCredentialRow,
  verifyAuthorization = false,
): IntegrationCredentialRow {
  const usableStatus =
    current?.status === 'active' ||
    (verifyAuthorization && (current?.status === 'expired' || current?.status === 'error'));
  if (
    !current ||
    !usableStatus ||
    current.connectionGeneration !== expected.connectionGeneration ||
    current.externalAccountId !== expected.externalAccountId ||
    !current.encryptedAccessToken ||
    !current.encryptedRefreshToken
  ) {
    throw new Error('Integration credential is not usable; reconnect your account');
  }
  return current;
}

/** The optional worker context fences refresh writes against a lost job lease. */
export async function getFreshAccessToken(
  expected: IntegrationCredentialRow,
  context?: Pick<BackgroundJobContext, 'database' | 'transaction'>,
  options: { verifyAuthorization?: boolean } = {},
): Promise<string> {
  const database = context?.database ?? db;
  const readCurrent = async () => {
    const [row] = await database
      .select()
      .from(integrationCredentials)
      .where(eq(integrationCredentials.id, expected.id))
      .limit(1);
    return requireCurrentConnection(row, expected, options.verifyAuthorization);
  };
  const write = <Result>(action: (writer: Pick<typeof db, 'update'>) => Promise<Result>): Promise<Result> =>
    context ? context.transaction(action) : db.transaction(action);
  const current = await readCurrent();
  if (!options.verifyAuthorization && isTokenFresh(current)) {
    return decryptStravaCredential(current.encryptedAccessToken!);
  }
  const provider = getProvider(current.provider);
  if (!provider) {
    throw new Error('Unsupported integration provider');
  }
  const refreshCiphertext = current.encryptedRefreshToken!;
  const unchanged = and(
    eq(integrationCredentials.id, current.id),
    eq(integrationCredentials.connectionGeneration, current.connectionGeneration),
    eq(integrationCredentials.status, current.status),
    eq(integrationCredentials.encryptedRefreshToken, refreshCiphertext),
  );
  let refreshed;
  try {
    refreshed = await provider.refreshTokens(decryptStravaCredential(refreshCiphertext));
  } catch (error) {
    if (error instanceof IntegrationHttpError && (error.statusCode === 400 || error.statusCode === 401)) {
      const winner = await readCurrent();
      if (winner.encryptedRefreshToken !== refreshCiphertext && isTokenFresh(winner)) {
        return decryptStravaCredential(winner.encryptedAccessToken!);
      }
      await write(async (writer) => {
        await writer
          .update(integrationCredentials)
          .set({ status: 'expired', lastError: 'Reconnect your account', updatedAt: new Date() })
          .where(unchanged);
      });
    }
    throw error;
  }
  const updated = await write((writer) =>
    writer
      .update(integrationCredentials)
      .set({
        encryptedAccessToken: encryptStravaCredential(refreshed.accessToken),
        encryptedRefreshToken: encryptStravaCredential(refreshed.refreshToken),
        tokenExpiresAt: refreshed.expiresAt,
        status: 'active',
        lastError: null,
        updatedAt: new Date(),
      })
      .where(unchanged)
      .returning({ id: integrationCredentials.id }),
  );
  if (updated.length > 0) {
    return refreshed.accessToken;
  }
  const winner = await readCurrent();
  if (!isTokenFresh(winner)) {
    throw new Error('Integration token refresh must be retried');
  }
  return decryptStravaCredential(winner.encryptedAccessToken!);
}

/** Stop local access first; provider revocation is bounded and best effort. */
export async function disconnect(userId: string, provider: ProviderName): Promise<boolean> {
  const [credential] = await db
    .select()
    .from(integrationCredentials)
    .where(and(eq(integrationCredentials.userId, userId), eq(integrationCredentials.provider, provider)))
    .limit(1);
  if (!credential || credential.status === 'revoked' || credential.status === 'disconnecting') {
    return false;
  }
  const generation = randomUUID();
  const removed = await db.transaction(async (transaction) => {
    const changed = await transaction
      .update(integrationCredentials)
      .set({
        status: 'disconnecting',
        encryptedAccessToken: null,
        encryptedRefreshToken: null,
        tokenExpiresAt: null,
        externalAccountId: null,
        externalAccountName: null,
        scopes: null,
        autoSyncEnabled: false,
        autoSyncEnabledAt: null,
        lastSyncAt: null,
        connectionGeneration: generation,
        lastError: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(integrationCredentials.id, credential.id),
          eq(integrationCredentials.connectionGeneration, credential.connectionGeneration),
        ),
      )
      .returning({ id: integrationCredentials.id });
    if (!changed.length) {
      return false;
    }
    await redactIntegrationExports(transaction, userId, provider);
    return true;
  });
  if (!removed) {
    return false;
  }
  try {
    const storedToken = credential.encryptedRefreshToken ?? credential.encryptedAccessToken;
    if (storedToken) {
      await getProvider(provider)?.revoke(decryptStravaCredential(storedToken));
    }
  } catch {
    logger.warn('[Integrations] Provider revocation failed; local connection is disabled');
  } finally {
    await db
      .update(integrationCredentials)
      .set({ status: 'revoked', externalAccountName: null, updatedAt: new Date() })
      .where(
        and(eq(integrationCredentials.id, credential.id), eq(integrationCredentials.connectionGeneration, generation)),
      );
  }
  return true;
}

export async function setAutoSync(
  userId: string,
  provider: ProviderName,
  enabled: boolean,
): Promise<IntegrationCredentialRow | null> {
  if (enabled) {
    assertIntegrationAvailable(provider);
  }
  const updated = await db
    .update(integrationCredentials)
    .set({ autoSyncEnabled: enabled, autoSyncEnabledAt: enabled ? new Date() : null, updatedAt: new Date() })
    .where(
      and(
        eq(integrationCredentials.userId, userId),
        eq(integrationCredentials.provider, provider),
        eq(integrationCredentials.status, 'active'),
      ),
    )
    .returning();
  return updated[0] ?? null;
}
