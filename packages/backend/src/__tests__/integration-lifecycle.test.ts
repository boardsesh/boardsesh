import { randomUUID } from 'node:crypto';
import { beforeEach, afterEach, describe, it, expect, vi } from 'vite-plus/test';
import { eq, inArray } from 'drizzle-orm';
import { integrationCredentials, integrationExports, users } from '@boardsesh/db/schema';
import { db } from '../db/client';
import {
  getIntegrationAdmission,
  getIntegrationAvailability,
  IntegrationCapacityError,
  getIntegrationWorkerAvailability,
  integrationAthleteCapacity,
} from '../integrations/availability';
import { disconnect, upsertCredential, getFreshAccessToken, setAutoSync } from '../integrations/credentials';
import { stravaRevocationFamily } from '../workers/families/strava-revocation';
import type { BackgroundJobContext } from '../workers/families/types';

const { revoke, checkRevoked, refresh } = vi.hoisted(() => ({
  revoke: vi.fn(),
  checkRevoked: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock('@boardsesh/crypto', async (original) => ({
  ...(await original<typeof import('@boardsesh/crypto')>()),
  encryptStravaCredential: (input: string) => `encrypted:${input}`,
  decryptStravaCredential: (input: string) => input.replace(/^encrypted:/, ''),
}));
vi.mock('../integrations/registry', async (original) => ({
  ...(await original<typeof import('../integrations/registry')>()),
  getProvider: () => ({ revoke, refreshTokens: refresh }),
}));
vi.mock('../integrations/strava', async (original) => ({
  ...(await original<typeof import('../integrations/strava')>()),
  isStravaAccessRevoked: checkRevoked,
}));
const userIds = ['strava-lifecycle-a', 'strava-lifecycle-b'];
const tokens = {
  accessToken: 'access',
  refreshToken: 'refresh',
  externalAccountId: '101',
  externalAccountName: 'Climber',
  expiresAt: new Date(Date.now() + 3_600_000),
  scopes: 'read,activity:write',
};
const context: BackgroundJobContext = {
  runId: randomUUID(),
  family: 'strava-revocation',
  signal: new AbortController().signal,
  expiresAt: Date.now() + 120_000,
  database: db,
  transaction: (callback) => db.transaction(callback),
  enqueue: vi.fn(),
};
const credential = async (userId = userIds[0]) =>
  (await db.select().from(integrationCredentials).where(eq(integrationCredentials.userId, userId)))[0];
beforeEach(async () => {
  vi.clearAllMocks();
  refresh.mockResolvedValue({
    accessToken: 'fresh',
    refreshToken: 'fresh-refresh',
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  for (const [key, setting] of Object.entries({
    STRAVA_CLIENT_ID: 'test',
    STRAVA_CLIENT_SECRET: 'test',
    AURORA_CREDENTIALS_SECRET: 'test-credential-key',
    STRAVA_CREDENTIALS_SECRET: 'test-strava-credential-key',
    BACKEND_PUBLIC_URL: 'https://backend.test',
    NEXTAUTH_SECRET: 'test',
    STRAVA_INTEGRATION_ENABLED: 'true',
    STRAVA_ATHLETE_CAPACITY: '1',
  })) {
    vi.stubEnv(key, setting);
  }
  await db
    .insert(users)
    .values(userIds.map((id) => ({ id, email: `${id}@example.test` })))
    .onConflictDoNothing();
  await db.delete(integrationExports).where(inArray(integrationExports.userId, userIds));
  await db.delete(integrationCredentials).where(inArray(integrationCredentials.userId, userIds));
});
afterEach(() => vi.unstubAllEnvs());

describe('Strava beta admission and consent', () => {
  it('is unavailable until credentials and the gate are configured', () => {
    expect(getIntegrationAvailability('strava').available).toBe(true);
    vi.stubEnv('STRAVA_CREDENTIALS_SECRET', '');
    expect(getIntegrationAvailability('strava').unavailableReason).toBe('not_configured');
    // A Strava key equal to the Aurora key is refused, not silently shared.
    vi.stubEnv('STRAVA_CREDENTIALS_SECRET', 'test-credential-key');
    expect(getIntegrationAvailability('strava').unavailableReason).toBe('not_configured');
    vi.stubEnv('STRAVA_CREDENTIALS_SECRET', 'test-strava-credential-key');
    vi.stubEnv('STRAVA_INTEGRATION_ENABLED', 'false');
    expect(getIntegrationAvailability('strava').unavailableReason).toBe('not_enabled');
    vi.stubEnv('STRAVA_CLIENT_SECRET', '');
    expect(getIntegrationAvailability('strava').unavailableReason).toBe('not_configured');
  });
  it('lets the worker run without the OAuth-only and Aurora settings', () => {
    vi.stubEnv('NEXTAUTH_SECRET', '');
    vi.stubEnv('BACKEND_PUBLIC_URL', '');
    vi.stubEnv('AURORA_CREDENTIALS_SECRET', '');
    expect(getIntegrationWorkerAvailability('strava')).toEqual({
      available: true,
      unavailableReason: null,
    });
    expect(getIntegrationAvailability('strava').unavailableReason).toBe('not_configured');
    vi.stubEnv('NEXTAUTH_SECRET', 'test');
    expect(getIntegrationAvailability('strava').unavailableReason).toBe('not_configured');
    vi.stubEnv('BACKEND_PUBLIC_URL', 'https://backend.test');
    expect(getIntegrationAvailability('strava').available).toBe(true);
  });
  it('closes the worker without the Strava key, app credentials or switch', () => {
    vi.stubEnv('STRAVA_CREDENTIALS_SECRET', '');
    expect(getIntegrationWorkerAvailability('strava').unavailableReason).toBe('not_configured');
    vi.stubEnv('STRAVA_CREDENTIALS_SECRET', 'test-strava-credential-key');
    vi.stubEnv('STRAVA_CLIENT_ID', '');
    expect(getIntegrationWorkerAvailability('strava').unavailableReason).toBe('not_configured');
    vi.stubEnv('STRAVA_CLIENT_ID', 'test');
    vi.stubEnv('STRAVA_INTEGRATION_ENABLED', 'false');
    expect(getIntegrationWorkerAvailability('strava').unavailableReason).toBe('not_enabled');
  });
  it('defaults to the ten-athlete allowance and never reads malformed capacity as unlimited', () => {
    vi.stubEnv('STRAVA_ATHLETE_CAPACITY', '');
    expect(integrationAthleteCapacity()).toBe(10);
    vi.stubEnv('STRAVA_ATHLETE_CAPACITY', '25');
    expect(integrationAthleteCapacity()).toBe(25);
    vi.stubEnv('STRAVA_ATHLETE_CAPACITY', 'NaN');
    expect(integrationAthleteCapacity()).toBe(1);
    vi.stubEnv('STRAVA_ATHLETE_CAPACITY', '-10');
    expect(integrationAthleteCapacity()).toBe(1);
  });
  it('allows only one concurrent claimant for the last athlete slot', async () => {
    const outcomes = await Promise.allSettled(
      userIds.map((id, index) => upsertCredential(id, 'strava', { ...tokens, externalAccountId: String(101 + index) })),
    );
    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    expect(
      await db.select().from(integrationCredentials).where(inArray(integrationCredentials.userId, userIds)),
    ).toHaveLength(1);
  });
  it('admits anyone while slots are open and refuses new climbers once they fill', async () => {
    expect(await getIntegrationAdmission(userIds[0], 'strava')).toEqual({
      available: true,
      unavailableReason: null,
      remainingSlots: 1,
    });
    await upsertCredential(userIds[0], 'strava', tokens);
    // The slot holder stays admitted; everyone else sees the beta as full.
    expect(await getIntegrationAdmission(userIds[0], 'strava')).toEqual({
      available: true,
      unavailableReason: null,
      remainingSlots: 0,
    });
    expect(await getIntegrationAdmission(userIds[1], 'strava')).toEqual({
      available: false,
      unavailableReason: 'full',
      remainingSlots: 0,
    });
    await expect(
      upsertCredential(userIds[1], 'strava', { ...tokens, externalAccountId: '202' }),
    ).rejects.toBeInstanceOf(IntegrationCapacityError);
    // A disconnect hands the slot back.
    await disconnect(userIds[0], 'strava');
    expect((await getIntegrationAdmission(userIds[1], 'strava')).available).toBe(true);
  });
  it('reports a closed integration without counting slots', async () => {
    vi.stubEnv('STRAVA_INTEGRATION_ENABLED', 'false');
    expect(await getIntegrationAdmission(userIds[0], 'strava')).toEqual({
      available: false,
      unavailableReason: 'not_enabled',
      remainingSlots: null,
    });
  });
  it('keeps automatic uploads off for a client that did not disclose them', async () => {
    // Older app builds still tell the climber uploads start off.
    await upsertCredential(userIds[0], 'strava', tokens);
    expect(await credential()).toMatchObject({ autoSyncEnabled: false, autoSyncEnabledAt: null });
  });
  it('turns automatic uploads on for a disclosed new connection and preserves opt-out through reconnection', async () => {
    await upsertCredential(userIds[0], 'strava', tokens, { autoSyncOnConnect: true });
    expect(await credential()).toMatchObject({ autoSyncEnabled: true });
    expect((await credential()).autoSyncEnabledAt).toBeInstanceOf(Date);
    await setAutoSync(userIds[0], 'strava', false);
    const previousGeneration = (await credential()).connectionGeneration;
    await upsertCredential(userIds[0], 'strava', tokens);
    expect((await credential()).connectionGeneration).not.toBe(previousGeneration);
    expect((await credential()).autoSyncEnabled).toBe(false);
  });
  it('does not turn the legacy default into consent on reconnect', async () => {
    await upsertCredential(userIds[0], 'strava', tokens);
    await db
      .update(integrationCredentials)
      .set({ autoSyncEnabled: true, autoSyncEnabledAt: null })
      .where(eq(integrationCredentials.userId, userIds[0]));
    await upsertCredential(userIds[0], 'strava', tokens);
    expect(await credential()).toMatchObject({ autoSyncEnabled: false, autoSyncEnabledAt: null });
  });
  it('requires disconnect before switching athletes', async () => {
    await upsertCredential(userIds[0], 'strava', tokens);
    await expect(upsertCredential(userIds[0], 'strava', { ...tokens, externalAccountId: '999' })).rejects.toThrow(
      'Disconnect',
    );
  });
});

describe('revocation and reconnect boundaries', () => {
  it.each(['disconnect', 'webhook'] as const)(
    '%s erases provider details while retaining safe dedupe outcomes',
    async (path) => {
      await upsertCredential(userIds[0], 'strava', tokens);
      await setAutoSync(userIds[0], 'strava', true);
      const linked = await credential();
      const snapshot = {
        activity: {
          name: 'Personal session',
          description: 'Private recap',
          startDateLocal: '2026-12-05T10:00:00',
          elapsedSeconds: 60,
        },
        summary: {},
      };
      const statuses = ['success', 'queued', 'uploading', 'error', 'pending'];
      await db.insert(integrationExports).values(
        statuses.map((status) => ({
          provider: 'strava',
          userId: userIds[0],
          sessionType: 'party',
          sessionId: `redaction-${status}`,
          status,
          snapshot: status === 'pending' ? null : snapshot,
          credentialId: linked.id,
          externalAccountId: tokens.externalAccountId,
          externalActivityId: status === 'success' ? '456' : null,
          connectionGeneration: linked.connectionGeneration,
          dispatchedAt: status === 'uploading' ? new Date() : null,
        })),
      );
      if (path === 'disconnect') {
        await disconnect(userIds[0], 'strava');
      } else {
        checkRevoked.mockResolvedValue(true);
        await stravaRevocationFamily.execute(context, {
          credentialId: String(linked.id),
          connectionGeneration: linked.connectionGeneration,
        });
      }
      expect(await credential()).toMatchObject({
        status: 'revoked',
        externalAccountId: null,
        externalAccountName: null,
        encryptedAccessToken: null,
        encryptedRefreshToken: null,
        scopes: null,
        autoSyncEnabled: false,
        autoSyncEnabledAt: null,
        lastSyncAt: null,
      });
      const exports = await db.select().from(integrationExports).where(eq(integrationExports.userId, userIds[0]));
      for (const exported of exports) {
        expect(exported).toMatchObject({ externalActivityId: null, externalAccountId: null, snapshot: null });
      }
      const states = Object.fromEntries(exports.map((exported) => [exported.sessionId, exported.status]));
      expect(states).toEqual({
        'redaction-success': 'success',
        'redaction-queued': 'cancelled',
        'redaction-uploading': 'uncertain',
        'redaction-error': 'cancelled',
        'redaction-pending': 'uncertain',
      });
      expect(exports.find((exported) => exported.sessionId === 'redaction-uploading')?.dispatchedAt).toBeInstanceOf(
        Date,
      );
      // Connecting again after a disconnect is a new coupling: uploads default on.
      await upsertCredential(
        userIds[0],
        'strava',
        { ...tokens, externalAccountId: '999' },
        { autoSyncOnConnect: true },
      );
      expect(await credential()).toMatchObject({ externalAccountId: '999', autoSyncEnabled: true });
    },
  );

  it('stops local access before waiting for provider revoke', async () => {
    await upsertCredential(userIds[0], 'strava', tokens);
    const previous = await credential();
    revoke.mockImplementation(async () => {
      expect((await credential()).encryptedAccessToken).toBeNull();
      await expect(getFreshAccessToken(previous)).rejects.toThrow('not usable');
      await expect(upsertCredential(userIds[0], 'strava', tokens)).rejects.toThrow('in progress');
    });
    expect(await disconnect(userIds[0], 'strava')).toBe(true);
    expect((await credential()).status).toBe('revoked');
    expect(await disconnect(userIds[0], 'strava')).toBe(false);
  });
  it('an unsigned event cannot disconnect a still-authorized athlete', async () => {
    await upsertCredential(userIds[0], 'strava', tokens);
    const linked = await credential();
    checkRevoked.mockResolvedValue(false);
    await stravaRevocationFamily.execute(context, {
      credentialId: String(linked.id),
      connectionGeneration: linked.connectionGeneration,
    });
    expect((await credential()).status).toBe('active');
  });
  it('a spoofed event cannot revoke an expired token with a valid refresh grant', async () => {
    await upsertCredential(userIds[0], 'strava', tokens);
    await db
      .update(integrationCredentials)
      .set({ status: 'expired', tokenExpiresAt: new Date(0) })
      .where(eq(integrationCredentials.userId, userIds[0]));
    const linked = await credential();
    checkRevoked.mockResolvedValue(false);
    await stravaRevocationFamily.execute(context, {
      credentialId: String(linked.id),
      connectionGeneration: linked.connectionGeneration,
    });
    expect(refresh).toHaveBeenCalled();
    expect((await credential()).status).toBe('active');
  });
  it('confirmed provider revocation clears tokens and cancels the old generation', async () => {
    await upsertCredential(userIds[0], 'strava', tokens);
    const linked = await credential();
    checkRevoked.mockResolvedValue(true);
    await stravaRevocationFamily.execute(context, {
      credentialId: String(linked.id),
      connectionGeneration: linked.connectionGeneration,
    });
    expect(await credential()).toMatchObject({
      status: 'revoked',
      encryptedAccessToken: null,
      encryptedRefreshToken: null,
      autoSyncEnabled: false,
    });
    await expect(getFreshAccessToken(linked)).rejects.toThrow('not usable');
  });
  it('a delayed event for the previous connection cannot revoke a new one', async () => {
    await upsertCredential(userIds[0], 'strava', tokens);
    const old = await credential();
    await upsertCredential(userIds[0], 'strava', tokens);
    await stravaRevocationFamily.execute(context, {
      credentialId: String(old.id),
      connectionGeneration: old.connectionGeneration,
    });
    expect(checkRevoked).not.toHaveBeenCalled();
    expect((await credential()).status).toBe('active');
  });
});
