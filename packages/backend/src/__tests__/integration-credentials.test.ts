// @ts-nocheck — __tests__ is excluded from tsconfig.json, so the type-aware
// lint can't resolve node globals or `node:*` specifiers. Type-checking happens
// at test-run time via vitest.
//
// Covers the token-refresh concurrency contract of getFreshAccessToken: the
// row is re-read at entry, the persist is optimistically locked on the stored
// refresh-token ciphertext, and a 400/401 refresh failure checks for a
// concurrent winner before marking the credential expired.
import { describe, it, expect, vi, beforeEach } from 'vite-plus/test';

// --- db mock ----------------------------------------------------------------
// Successive select(...).from(...).where(...).limit(...) chains consume
// `selectResults` in call order (getFreshAccessToken re-reads the row at entry
// and again on a failed refresh). update(...).set(...).where(...) records calls.
const selectResults = [];
let selectIndex = 0;
const updateCalls = [];
const updateResults = [];

vi.mock('../db/client', () => {
  const db = {
    select: vi.fn(() => {
      const current = selectIndex++;
      const resolved = selectResults[current] ?? [];
      const chain = {
        from: vi.fn(() => chain),
        where: vi.fn(() => ({ limit: vi.fn(() => Promise.resolve(resolved)) })),
      };
      return chain;
    }),
    transaction: vi.fn((action) => action(db)),
    update: vi.fn(() => ({
      set: vi.fn((values) => ({
        where: vi.fn(() => {
          updateCalls.push({ set: values });
          const result = Promise.resolve(undefined);
          result.returning = vi.fn(() => Promise.resolve(updateResults.length ? updateResults.shift() : [{ id: 1n }]));
          return result;
        }),
      })),
    })),
  };
  return { db };
});

// Identity "encryption" so ciphertext comparisons stay readable in fixtures.
vi.mock('@boardsesh/crypto', () => ({
  encryptStravaCredential: (value) => `enc:${value}`,
  decryptStravaCredential: (value) => value.replace(/^enc:/, ''),
}));

const refreshTokens = vi.fn();
vi.mock('../integrations/registry', async () => {
  const actual = await vi.importActual('../integrations/registry');
  return {
    ...actual,
    getProvider: vi.fn(() => ({
      provider: 'strava',
      refreshTokens: (...args) => refreshTokens(...args),
    })),
  };
});

import { IntegrationHttpError } from '../integrations/strava';
import { getFreshAccessToken } from '../integrations/credentials';

const FUTURE = new Date(Date.now() + 60 * 60 * 1000);
const PAST = new Date(Date.now() - 60 * 60 * 1000);

function credRow(overrides = {}) {
  return {
    id: 1n,
    userId: 'user-1',
    provider: 'strava',
    connectionGeneration: '11111111-1111-4111-8111-111111111111',
    externalAccountId: '111',
    encryptedAccessToken: 'enc:stale-access',
    encryptedRefreshToken: 'enc:stale-refresh',
    tokenExpiresAt: PAST,
    status: 'active',
    ...overrides,
  };
}

describe('getFreshAccessToken', () => {
  beforeEach(() => {
    selectResults.length = 0;
    selectIndex = 0;
    updateCalls.length = 0;
    updateResults.length = 0;
    vi.clearAllMocks();
  });

  it("uses a concurrent refresher's token when the re-read shows it is already fresh", async () => {
    // The caller holds a stale row, but another request refreshed in between:
    // the re-read returns fresh tokens, so no provider call happens at all.
    selectResults.push([
      credRow({
        encryptedAccessToken: 'enc:winner-access',
        encryptedRefreshToken: 'enc:winner-refresh',
        tokenExpiresAt: FUTURE,
      }),
    ]);

    const accessToken = await getFreshAccessToken(credRow());

    expect(accessToken).toBe('winner-access');
    expect(refreshTokens).not.toHaveBeenCalled();
    expect(updateCalls).toHaveLength(0);
  });

  it('refreshes an expiring token and persists the rotation', async () => {
    selectResults.push([credRow()]);
    refreshTokens.mockResolvedValueOnce({
      accessToken: 'new-access',
      refreshToken: 'new-refresh',
      expiresAt: FUTURE,
    });

    const accessToken = await getFreshAccessToken(credRow());

    expect(accessToken).toBe('new-access');
    expect(refreshTokens).toHaveBeenCalledWith('stale-refresh');
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0].set.encryptedRefreshToken).toBe('enc:new-refresh');
    expect(updateCalls[0].set.lastError).toBeNull();
  });

  it("recovers from a 401 refresh by returning a concurrent winner's token instead of expiring the credential", async () => {
    // Our refresh token was already used (and rotated) by a concurrent
    // request, so the provider rejects it — but the re-read shows the winner's
    // tokens, which are good to use.
    selectResults.push([credRow()]);
    selectResults.push([
      credRow({
        encryptedAccessToken: 'enc:winner-access',
        encryptedRefreshToken: 'enc:winner-refresh',
        tokenExpiresAt: FUTURE,
      }),
    ]);
    refreshTokens.mockRejectedValueOnce(new IntegrationHttpError('invalid_grant', 400));

    const accessToken = await getFreshAccessToken(credRow());

    expect(accessToken).toBe('winner-access');
    expect(updateCalls.some((call) => call.set.status === 'expired')).toBe(false);
  });

  it('marks the credential expired on a 401 refresh with no concurrent winner', async () => {
    selectResults.push([credRow()]);
    selectResults.push([credRow()]); // re-read: unchanged, nobody else refreshed
    refreshTokens.mockRejectedValueOnce(new IntegrationHttpError('unauthorized', 401));

    await expect(getFreshAccessToken(credRow())).rejects.toThrow('unauthorized');
    expect(updateCalls.some((call) => call.set.status === 'expired')).toBe(true);
  });
});

describe('connection boundaries', () => {
  beforeEach(() => {
    selectResults.length = 0;
    selectIndex = 0;
    updateCalls.length = 0;
    updateResults.length = 0;
    vi.clearAllMocks();
  });
  it.each([
    ['deleted', undefined],
    ['revoked', credRow({ status: 'revoked' })],
    ['replaced', credRow({ connectionGeneration: '22222222-2222-4222-8222-222222222222' })],
    ['different athlete', credRow({ externalAccountId: '222' })],
  ])('never uses a %s connection held by an old job', async (_label, row) => {
    selectResults.push(row ? [row] : []);
    await expect(getFreshAccessToken(credRow())).rejects.toThrow('not usable');
    expect(refreshTokens).not.toHaveBeenCalled();
  });
  it('does not return newly refreshed tokens when disconnected during refresh', async () => {
    selectResults.push([credRow()], []);
    updateResults.push([]);
    refreshTokens.mockResolvedValueOnce({ accessToken: 'new', refreshToken: 'new-refresh', expiresAt: FUTURE });
    await expect(getFreshAccessToken(credRow())).rejects.toThrow('not usable');
  });
});
