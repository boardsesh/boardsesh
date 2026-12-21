import { describe, it, expect, vi, beforeEach, afterEach } from 'vite-plus/test';
import type { Session } from 'next-auth';
import { ABSENT_PASSWORD_HASH } from '@boardsesh/auth-protocol/password-hash';
import { findAccountsByEmail } from '@boardsesh/db/queries/account-email';
import type { StoredAccount } from '@/app/test-utils/account-email-lookup';
import { authOptions } from '../auth-options';

const lookup = vi.hoisted(() => ({ stored: [] as StoredAccount[] }));
vi.mock('@boardsesh/db/queries/account-email', async () => {
  const { fakeAccountEmailLookup } = await import('@/app/test-utils/account-email-lookup');
  return fakeAccountEmailLookup(() => lookup.stored);
});

const { mockAdapterCreateUser, mockAdapterUpdateUser, mockAdapterGetUser } = vi.hoisted(() => ({
  mockAdapterCreateUser: vi.fn(),
  mockAdapterUpdateUser: vi.fn(),
  mockAdapterGetUser: vi.fn(),
}));

// Mock server-only before any imports
vi.mock('server-only', () => ({}));

// Mock drizzle-orm query builder helpers (values are passed to mocked DB methods, so content is irrelevant)
vi.mock('drizzle-orm', () => ({
  and: vi.fn((...args: unknown[]) => ({ _type: 'and', args })),
  eq: vi.fn((col: unknown, val: unknown) => ({ _type: 'eq', col, val })),
  isNull: vi.fn((col: unknown) => ({ _type: 'isNull', col })),
}));

// Adapter mutations stay visible so the OAuth rejection tests can prove that a
// missing-email callback stops before NextAuth's persistence boundary.
vi.mock('@auth/drizzle-adapter', () => ({
  DrizzleAdapter: vi.fn(() => ({
    createUser: mockAdapterCreateUser,
    updateUser: mockAdapterUpdateUser,
    getUser: mockAdapterGetUser,
  })),
}));

// Mock OAuth providers — only present in the array; we test callbacks, not provider config
vi.mock('next-auth/providers/google', () => ({ default: vi.fn(() => ({ id: 'google' })) }));
vi.mock('next-auth/providers/apple', () => ({ default: vi.fn(() => ({ id: 'apple' })) }));
// Preserve `id` and `authorize` so tests can retrieve them from authOptions.providers
vi.mock('next-auth/providers/credentials', () => ({
  default: vi.fn((opts: { id?: string; authorize?: unknown }) => ({
    id: opts.id ?? 'credentials',
    authorize: opts.authorize,
  })),
}));

// Mock native-oauth transfer verification
const mockVerifyNativeOAuthTransferToken = vi.fn();
const mockNativeOAuthTransferSpentMarker = vi.fn();
vi.mock('../native-oauth-transfer', () => ({
  verifyNativeOAuthTransferToken: (...args: unknown[]) => mockVerifyNativeOAuthTransferToken(...args),
  nativeOAuthTransferSpentMarker: (...args: unknown[]) => mockNativeOAuthTransferSpentMarker(...args),
}));

// Mock bcrypt
const mockBcryptCompare = vi.fn();
vi.mock('bcryptjs', () => ({
  default: {
    compare: (...args: unknown[]) => mockBcryptCompare(...args),
  },
  compare: (...args: unknown[]) => mockBcryptCompare(...args),
}));

// --- DB mock ---
// We need to be able to swap return values per-test, so keep a mutable reference.
type MockInsertChain = { onConflictDoNothing: () => unknown };
const mockDbInsertValues = vi.fn((_values?: unknown): MockInsertChain => ({
  onConflictDoNothing: vi.fn().mockResolvedValue(undefined),
}));
const mockDbUpdate = vi.fn();
const mockDbSet = vi.fn();
const mockDbUpdateWhere = vi.fn();
const mockDbSelect = vi.fn();
const mockDbFrom = vi.fn();
const mockDbWhere = vi.fn();
const mockDbLimit = vi.fn();

vi.mock('@/app/lib/db/db', () => ({
  getDb: () => ({
    insert: () => ({ values: mockDbInsertValues }),
    update: (...args: unknown[]) => mockDbUpdate(...args),
    select: (...args: unknown[]) => mockDbSelect(...args),
  }),
}));

vi.mock('@/app/lib/db/schema', () => ({
  users: {
    id: 'users.id',
    email: 'users.email',
    emailVerified: 'users.emailVerified',
  },
  accounts: {},
  sessions: {},
  verificationTokens: {},
  userCredentials: {
    userId: 'userCredentials.userId',
    passwordHash: 'userCredentials.passwordHash',
  },
  userProfiles: {},
  authSubjectCutoffs: {
    userId: 'authSubjectCutoffs.userId',
    generation: 'authSubjectCutoffs.generation',
  },
}));

// Import after mocks are registered

// Helper to grab the signIn callback
type SignInParams = Parameters<NonNullable<NonNullable<typeof authOptions.callbacks>['signIn']>>[0];

type SignInTestParams = Omit<Partial<SignInParams>, 'profile'> & {
  profile?: NonNullable<SignInParams['profile']> & { email_verified?: boolean | string };
};

async function callSignIn(params: SignInTestParams) {
  const cb = authOptions.callbacks?.signIn;
  if (!cb) {
    throw new Error('signIn callback not defined');
  }
  return cb(params as SignInParams);
}

describe('authOptions.callbacks.signIn', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    // Default DB chain: update().set().where() resolves
    mockDbUpdate.mockReturnValue({ set: mockDbSet });
    mockDbSet.mockReturnValue({ where: mockDbUpdateWhere });
    mockDbUpdateWhere.mockResolvedValue(undefined);

    // Default DB chain: select().from().where().limit() resolves to empty
    mockDbSelect.mockReturnValue({ from: mockDbFrom });
    mockDbFrom.mockReturnValue({ where: mockDbWhere });
    mockDbWhere.mockReturnValue({ limit: mockDbLimit });
    mockDbLimit.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // -------------------------------------------------------------------------
  // OAuth provider paths
  // -------------------------------------------------------------------------

  describe('OAuth profiles without an email', () => {
    it.each(['google', 'apple'] as const)('rejects %s before any database create or update', async (provider) => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const result = await callSignIn({
        user: { id: `${provider}-profile-id`, email: null, name: 'No Email' },
        account: { provider, type: 'oauth', providerAccountId: `${provider}-account-id` },
      });

      expect(result).toBe('/auth/error?error=OAuthEmailRequired');
      expect(mockDbUpdate).not.toHaveBeenCalled();
      expect(mockDbSelect).not.toHaveBeenCalled();
      expect(mockAdapterCreateUser).not.toHaveBeenCalled();
      expect(mockAdapterUpdateUser).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledOnce();
      expect(JSON.parse(String(warnSpy.mock.calls[0]?.[0]))).toEqual({
        event: 'oauth_sign_in_rejected',
        provider,
        error_code: 'OAuthEmailRequired',
      });

      warnSpy.mockRestore();
    });

    it.each([undefined, '', '   '])('also rejects a non-usable email value (%s)', async (email) => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const result = await callSignIn({
        user: { id: 'google-profile-id', email, name: 'No Email' },
        account: { provider: 'google', type: 'oauth', providerAccountId: 'google-account-id' },
      });

      expect(result).toBe('/auth/error?error=OAuthEmailRequired');
      expect(mockDbUpdate).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('allow-lists provider names before writing structured telemetry', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      await callSignIn({
        user: { id: 'unknown-profile-id', email: null },
        account: {
          provider: 'attacker@example.com',
          type: 'oauth',
          providerAccountId: 'identifier-that-must-not-be-logged',
        },
      });

      const telemetry = String(warnSpy.mock.calls[0]?.[0]);
      expect(JSON.parse(telemetry)).toEqual({
        event: 'oauth_sign_in_rejected',
        provider: 'unknown',
        error_code: 'OAuthEmailRequired',
      });
      expect(telemetry).not.toContain('attacker@example.com');
      expect(telemetry).not.toContain('identifier-that-must-not-be-logged');
      expect(telemetry).not.toContain('unknown-profile-id');

      warnSpy.mockRestore();
    });

    it.each(['google', 'apple'] as const)(
      'keeps an existing linked %s account working when the raw provider profile omits email',
      async (provider) => {
        mockDbLimit.mockResolvedValue([{ userId: 'linked-user' }]);
        const result = await callSignIn({
          // NextAuth resolves a linked account before signIn and supplies the
          // stored user here; the raw provider profile may omit email later.
          user: { id: 'linked-user', email: 'stored@example.com', name: 'Linked' },
          account: { provider, type: 'oauth', providerAccountId: `${provider}-linked-id` },
          profile: { sub: `${provider}-profile-id` },
        });

        expect(result).toBe(true);
        expect(mockDbUpdate).toHaveBeenCalledTimes(1);
        expect(mockDbSet).toHaveBeenCalledWith({ emailVerified: expect.any(Date) });
      },
    );
  });

  describe('unverified browser fallback cannot link an occupied email', () => {
    beforeEach(() => {
      lookup.stored = [{ id: 'existing-owner', email: 'Existing@Example.test' }];
    });

    afterEach(() => {
      lookup.stored = [];
    });

    it.each([
      ['google', false],
      ['google', undefined],
      ['apple', false],
      ['apple', 'false'],
      ['facebook', undefined],
    ] as const)('refuses an unlinked %s claim with assertion %s', async (provider, assertion) => {
      expect(
        await callSignIn({
          user: { id: 'unlinked-profile', email: 'existing@example.test' },
          account: { provider, type: 'oauth', providerAccountId: 'unlinked-subject' },
          profile: { email_verified: assertion },
        }),
      ).toBe(false);
      expect(mockDbUpdate).not.toHaveBeenCalled();
      expect(mockAdapterCreateUser).not.toHaveBeenCalled();
    });

    it.each([
      ['google', true],
      ['apple', 'true'],
    ] as const)('allows a verified %s claim to use the existing owner', async (provider, assertion) => {
      expect(
        await callSignIn({
          user: { id: 'unlinked-profile', email: 'existing@example.test' },
          account: { provider, type: 'oauth', providerAccountId: 'unlinked-subject' },
          profile: { email_verified: assertion },
        }),
      ).toBe(true);
    });

    it('keeps a returning linked subject signed in without a new email assertion', async () => {
      mockDbLimit.mockResolvedValue([{ userId: 'existing-owner' }]);
      expect(
        await callSignIn({
          user: { id: 'existing-owner', email: 'Existing@Example.test' },
          account: { provider: 'google', type: 'oauth', providerAccountId: 'linked-subject' },
          profile: {},
        }),
      ).toBe(true);
    });

    it('refuses a subject linked to a different owner', async () => {
      mockDbLimit.mockResolvedValue([{ userId: 'different-owner' }]);
      expect(
        await callSignIn({
          user: { id: 'existing-owner', email: 'Existing@Example.test' },
          account: { provider: 'google', type: 'oauth', providerAccountId: 'other-subject' },
          profile: { email_verified: false },
        }),
      ).toBe(false);
      expect(mockDbUpdate).not.toHaveBeenCalled();
    });

    it('refuses an unverified unlinked subject even before an address becomes occupied', async () => {
      expect(
        await callSignIn({
          user: { id: 'new-profile', email: 'free@example.test' },
          account: { provider: 'google', type: 'oauth', providerAccountId: 'new-subject' },
          profile: { email_verified: false },
        }),
      ).toBe(false);
    });
  });

  describe('OAuth provider (google)', () => {
    it('marks email as verified for new user and returns true', async () => {
      const result = await callSignIn({
        user: { id: 'user-1', email: 'user@example.com', name: 'Test' },
        account: { provider: 'google', type: 'oauth', providerAccountId: 'g-123' },
        profile: { email_verified: true },
      });

      expect(result).toBe(true);
      expect(mockDbUpdate).toHaveBeenCalledTimes(1);
      expect(mockDbSet).toHaveBeenCalledWith({ emailVerified: expect.any(Date) });
    });

    it('skips DB update when user has no id', async () => {
      const result = await callSignIn({
        user: { id: '', email: 'user@example.com', name: 'Test', emailVerified: null },
        account: { provider: 'google', type: 'oauth', providerAccountId: 'g-456' },
        profile: { email_verified: true },
      });

      expect(result).toBe(true);
      expect(mockDbUpdate).not.toHaveBeenCalled();
    });

    it('returns true even when DB update throws (best-effort)', async () => {
      mockDbUpdateWhere.mockRejectedValue(new Error('DB exploded'));
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const result = await callSignIn({
        user: { id: 'user-1', email: 'user@example.com' },
        account: { provider: 'google', type: 'oauth', providerAccountId: 'g-789' },
        profile: { email_verified: true },
      });

      expect(result).toBe(true);
      expect(warnSpy).toHaveBeenCalledWith('Failed to mark email as verified during OAuth sign-in:', expect.any(Error));
      warnSpy.mockRestore();
    });

    it('includes isNull condition so already-verified emails are not re-updated', async () => {
      const { isNull } = await import('drizzle-orm');

      await callSignIn({
        user: { id: 'user-1', email: 'user@example.com' },
        account: { provider: 'google', type: 'oauth', providerAccountId: 'g-101' },
        profile: { email_verified: true },
      });

      expect(isNull).toHaveBeenCalledWith('users.emailVerified');
    });
  });

  describe('OAuth provider (apple)', () => {
    it('marks email as verified and returns true', async () => {
      const result = await callSignIn({
        user: { id: 'user-2', email: 'apple@example.com' },
        account: { provider: 'apple', type: 'oauth', providerAccountId: 'a-123' },
        profile: { email_verified: true },
      });

      expect(result).toBe(true);
      expect(mockDbUpdate).toHaveBeenCalledTimes(1);
    });
  });

  describe('removed Facebook provider', () => {
    it.each([null, 'fb@example.com'])(
      'refuses new or returning Facebook callbacks without any identity writes (%s)',
      async (email) => {
        mockDbLimit.mockResolvedValue([{ userId: 'stored-facebook-owner' }]);
        expect(
          await callSignIn({
            user: { id: 'stored-facebook-owner', email },
            account: { provider: 'facebook', type: 'oauth', providerAccountId: 'stored-facebook-subject' },
            profile: { email_verified: true },
          }),
        ).toBe(false);
        expect(mockDbSelect).not.toHaveBeenCalled();
        expect(mockDbUpdate).not.toHaveBeenCalled();
        expect(mockDbInsertValues).not.toHaveBeenCalled();
        expect(mockAdapterCreateUser).not.toHaveBeenCalled();
        expect(mockAdapterUpdateUser).not.toHaveBeenCalled();
      },
    );

    it('never configures Facebook even when credentials remain in the environment', async () => {
      vi.stubEnv('FACEBOOK_CLIENT_ID', 'configured-id');
      vi.stubEnv('FACEBOOK_CLIENT_SECRET', 'configured-secret');
      vi.resetModules();
      const { authOptions: configured } = await import('../auth-options');
      expect(configured.providers.map((provider) => provider.id)).not.toContain('facebook');
    });
  });

  // -------------------------------------------------------------------------
  // native-oauth path (transfer token)
  // -------------------------------------------------------------------------

  describe('native-oauth provider', () => {
    it('returns true without any DB operations', async () => {
      const result = await callSignIn({
        user: { id: 'user-1', email: 'user@example.com' },
        account: { provider: 'native-oauth', type: 'credentials', providerAccountId: 'no-123' },
      });

      expect(result).toBe(true);
      expect(mockDbUpdate).not.toHaveBeenCalled();
      expect(mockDbSelect).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // credentials (email/password) path
  // -------------------------------------------------------------------------

  describe('credentials provider', () => {
    it('returns false when user has no email', async () => {
      const result = await callSignIn({
        user: { id: 'user-1' },
        account: { provider: 'credentials', type: 'credentials', providerAccountId: 'cred-123' },
      });

      expect(result).toBe(false);
    });

    it('returns true when email verification is disabled (default)', async () => {
      // EMAIL_VERIFICATION_ENABLED not set → disabled
      mockDbLimit.mockResolvedValue([{ id: 'user-1', email: 'user@example.com', emailVerified: null }]);

      const result = await callSignIn({
        user: { id: 'user-1', email: 'user@example.com' },
        account: { provider: 'credentials', type: 'credentials', providerAccountId: 'cred-123' },
      });

      expect(result).toBe(true);
    });

    it('returns true when email verification enabled and email is verified', async () => {
      vi.stubEnv('EMAIL_VERIFICATION_ENABLED', 'true');
      mockDbLimit.mockResolvedValue([{ id: 'user-1', email: 'user@example.com', emailVerified: new Date() }]);

      const result = await callSignIn({
        user: { id: 'user-1', email: 'user@example.com' },
        account: { provider: 'credentials', type: 'credentials', providerAccountId: 'cred-123' },
      });

      expect(result).toBe(true);
    });

    it('returns redirect URL when email verification enabled and email is not verified', async () => {
      vi.stubEnv('EMAIL_VERIFICATION_ENABLED', 'true');
      mockDbLimit.mockResolvedValue([{ id: 'user-1', email: 'user@example.com', emailVerified: null }]);

      const result = await callSignIn({
        user: { id: 'user-1', email: 'user@example.com' },
        account: { provider: 'credentials', type: 'credentials', providerAccountId: 'cred-123' },
      });

      expect(result).toMatch(/^https?:\/\/[^/]+\/auth\/verify-request\?error=EmailNotVerified$/);
    });

    it('returns true when email verification enabled but user not found in DB', async () => {
      vi.stubEnv('EMAIL_VERIFICATION_ENABLED', 'true');
      mockDbLimit.mockResolvedValue([]); // user not found

      const result = await callSignIn({
        user: { id: 'user-1', email: 'user@example.com' },
        account: { provider: 'credentials', type: 'credentials', providerAccountId: 'cred-123' },
      });

      // No existingUser[0] — condition is skipped → allow sign in
      expect(result).toBe(true);
    });

    it('returns true when EMAIL_VERIFICATION_ENABLED is not "true" (e.g. "false")', async () => {
      vi.stubEnv('EMAIL_VERIFICATION_ENABLED', 'false');
      mockDbLimit.mockResolvedValue([{ id: 'user-1', email: 'user@example.com', emailVerified: null }]);

      const result = await callSignIn({
        user: { id: 'user-1', email: 'user@example.com' },
        account: { provider: 'credentials', type: 'credentials', providerAccountId: 'cred-123' },
      });

      expect(result).toBe(true);
    });

    it('reads the verification stamp by the signed-in ID, never by an address another account can share', async () => {
      vi.stubEnv('EMAIL_VERIFICATION_ENABLED', 'true');
      mockDbLimit.mockResolvedValue([{ id: 'user-1', email: 'Shared@example.com', emailVerified: new Date() }]);

      await callSignIn({
        user: { id: 'user-1', email: 'Shared@example.com' },
        account: { provider: 'credentials', type: 'credentials', providerAccountId: 'cred-123' },
      });

      expect(mockDbWhere).toHaveBeenCalledWith({ _type: 'eq', col: 'users.id', val: 'user-1' });
    });
  });
});

// =============================================================================
// session callback — issue #3304: display name must not stay stuck at the
// sign-in-time JWT value after a Settings edit
// =============================================================================

type SessionParams = Parameters<NonNullable<NonNullable<typeof authOptions.callbacks>['session']>>[0];
type SessionResult = Session;

async function callSession(params: Partial<SessionParams>): Promise<SessionResult> {
  const cb = authOptions.callbacks?.session;
  if (!cb) {
    throw new Error('session callback not defined');
  }
  return (await cb(params as SessionParams)) as SessionResult;
}

describe('authOptions.callbacks.session', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    // Default DB chain: select().from().where().limit() resolves to empty
    mockDbSelect.mockReturnValue({ from: mockDbFrom });
    mockDbFrom.mockReturnValue({ where: mockDbWhere });
    mockDbWhere.mockReturnValue({ limit: mockDbLimit });
    mockDbLimit.mockResolvedValue([]);
  });

  // The session callback now reads the avatar/display name off the JWT (the
  // `jwt` callback keeps them fresh), so it must NOT query the DB — that's the
  // whole point of the perf change. Assert that below, and drive the display
  // fields from token claims here.
  it('overrides session.user.name with the JWT-cached displayName without hitting the DB', async () => {
    const result = await callSession({
      session: { user: { id: 'user-1', name: 'speedywalker8392', email: 'user@example.com' }, expires: '2099-01-01' },
      token: { sub: 'user-1', profileDisplayName: 'jojo' },
    });

    expect(result.user?.name).toBe('jojo');
    expect(mockDbSelect).not.toHaveBeenCalled();
  });

  it('leaves session.user.name unchanged when the JWT has no cached displayName', async () => {
    const result = await callSession({
      session: { user: { id: 'user-1', name: 'speedywalker8392' }, expires: '2099-01-01' },
      token: { sub: 'user-1' },
    });

    expect(result.user?.name).toBe('speedywalker8392');
    expect(mockDbSelect).not.toHaveBeenCalled();
  });

  it('leaves session.user.name unchanged when the cached displayName is null', async () => {
    const result = await callSession({
      session: { user: { id: 'user-1', name: 'speedywalker8392' }, expires: '2099-01-01' },
      token: { sub: 'user-1', profileAvatarUrl: 'https://cdn.example.com/avatar.jpg', profileDisplayName: null },
    });

    expect(result.user?.name).toBe('speedywalker8392');
  });

  it('leaves session.user.name unchanged when the cached displayName is an empty string (clearing does not live-revert to the auto-generated handle)', async () => {
    const result = await callSession({
      session: { user: { id: 'user-1', name: 'speedywalker8392' }, expires: '2099-01-01' },
      token: { sub: 'user-1', profileAvatarUrl: null, profileDisplayName: '' },
    });

    expect(result.user?.name).toBe('speedywalker8392');
  });

  it('overrides session.user.image with the JWT-cached avatarUrl when present (regression guard)', async () => {
    const result = await callSession({
      session: { user: { id: 'user-1', name: 'speedywalker8392', image: 'old.png' }, expires: '2099-01-01' },
      token: { sub: 'user-1', profileAvatarUrl: 'https://cdn.example.com/avatar.jpg' },
    });

    expect(result.user?.image).toBe('https://cdn.example.com/avatar.jpg');
  });

  it('sets session.user.id from token.sub', async () => {
    const result = await callSession({
      session: { user: { id: 'user-99', name: 'speedywalker8392' }, expires: '2099-01-01' },
      token: { sub: 'user-42' },
    });

    expect(result.user?.id).toBe('user-42');
  });

  it('exposes only the signed generation, including zero for historic cookies', async () => {
    const signed = await callSession({
      session: { user: { id: 'generation-fixture' }, authGeneration: 99, expires: '2099-01-01' },
      token: { sub: 'generation-fixture', gen: 5 },
    });
    expect(signed.authGeneration).toBe(5);
    const historic = await callSession({
      session: { user: { id: 'generation-fixture' }, expires: '2099-01-01' },
      token: { sub: 'generation-fixture' },
    });
    expect(historic.authGeneration).toBe(0);
    expect(mockDbSelect).not.toHaveBeenCalled();
  });

  it('exposes the stable login generation from the JWT', async () => {
    const result = await callSession({
      session: {
        user: { id: 'user-1', name: 'speedywalker8392' },
        authSessionId: 'old-login',
        expires: '2099-01-01',
      },
      token: { sub: 'user-1', authSessionId: 'login-generation-1' },
    });

    expect(result.authSessionId).toBe('login-generation-1');
  });
});

type JwtParams = Parameters<NonNullable<NonNullable<typeof authOptions.callbacks>['jwt']>>[0];

async function callJwt(params: Partial<JwtParams>) {
  const callback = authOptions.callbacks?.jwt;
  if (!callback) {
    throw new Error('jwt callback not defined');
  }
  return callback(params as JwtParams);
}

describe('authOptions.callbacks.jwt', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Default DB chain: select().from().where().limit() resolves to empty so the
    // profile-claim refresh below doesn't throw when a test doesn't care about it.
    mockDbSelect.mockReturnValue({ from: mockDbFrom });
    mockDbFrom.mockReturnValue({ where: mockDbWhere });
    mockDbWhere.mockReturnValue({ limit: mockDbLimit });
    mockDbLimit.mockResolvedValue([]);
  });

  it('preserves an existing login generation through cookie refreshes', async () => {
    const result = await callJwt({ token: { sub: 'user-1', authSessionId: 'login-generation-1' } });

    expect(result.authSessionId).toBe('login-generation-1');
  });

  it.each([true, false])('records exact OAuth account creation=%s from the adapter result', async (isNewUser) => {
    const userId = '602c83bf-e090-4c90-9f7e-08ca0b6b5dad';
    const createdAt = new Date('2026-10-10T00:00:00.000Z');
    // The sign-in reads its cutoff generation first (no row), then the creation time.
    mockDbLimit.mockResolvedValueOnce([]).mockResolvedValueOnce([{ createdAt }]).mockResolvedValueOnce([]);
    const result = await callJwt({
      token: { sub: userId },
      user: { id: userId },
      account: { provider: 'apple', type: 'oauth', providerAccountId: 'apple-sub' },
      isNewUser,
    });
    expect(result.nativeOAuthCreationProof).toEqual({
      authSessionId: result.authSessionId,
      provider: 'apple',
      signedInAt: expect.any(Number),
      accountCreation: { userId, provider: 'apple', accountCreated: isNewUser, createdAt: createdAt.toISOString() },
    });
  });

  it('clears previous signup proof when a later login has no exact creation result', async () => {
    const userId = '602c83bf-e090-4c90-9f7e-08ca0b6b5dad';
    const result = await callJwt({
      token: {
        sub: userId,
        authSessionId: 'old-session',
        nativeOAuthCreationProof: {
          authSessionId: 'old-session',
          provider: 'apple',
          signedInAt: Date.now(),
          accountCreation: { userId, provider: 'apple', accountCreated: true, createdAt: '2026-10-10T00:00:00.000Z' },
        },
      },
      user: { id: userId },
      account: { provider: 'apple', type: 'oauth', providerAccountId: 'apple-sub' },
    });
    expect(result.nativeOAuthCreationProof).toBeUndefined();
    expect(result.authSessionId).not.toBe('old-session');
  });

  it('retains unknown login ancestry when a preexisting JWT takes its rolling jti as a public SID', async () => {
    const result = await callJwt({ token: { sub: 'user-1', jti: 'existing-jti' } });

    expect(result.authSessionId).toBe('existing-jti');
    expect(result.legacy_no_sid).toBe(true);
    expect((await callJwt({ token: result })).legacy_no_sid).toBe(true);
    expect(result.auth_time).toBeUndefined();
  });

  it('creates a login generation when the JWT has no prior identifier', async () => {
    const result = await callJwt({ token: { sub: 'user-1' } });

    expect(result.authSessionId).toEqual(expect.any(String));
    expect(result.authSessionId).not.toBe('');
    expect(result.legacy_no_sid).toBe(true);
  });

  it('clears unknown historical ancestry only after a new authenticated sign-in', async () => {
    const result = await callJwt({
      token: { sub: 'user-1', authSessionId: 'historical-child', legacy_no_sid: true },
      user: { id: 'user-1' },
      account: { provider: 'credentials', type: 'credentials', providerAccountId: 'user-1' },
    });
    expect(result.legacy_no_sid).toBeUndefined();
    expect(result.authSessionId).not.toBe('historical-child');
    expect(result.auth_time).toEqual(expect.any(Number));
  });

  it('ignores hostile client session updates that try to replace historical ancestry and authentication claims', async () => {
    const result = await callJwt({
      token: { sub: 'user-1', authSessionId: 'historical-child', legacy_no_sid: true, gen: 0 },
      trigger: 'update',
      session: {
        legacy_no_sid: false,
        authSessionId: 'forged-stable-login',
        gen: 999,
        auth_time: Math.floor(Date.now() / 1000),
      },
    });
    expect(result).toMatchObject({ authSessionId: 'historical-child', legacy_no_sid: true, gen: 0 });
    expect(result.auth_time).toBeUndefined();
  });

  it('inherits historical ancestry from a trusted backend proof for an existing OAuth actor', async () => {
    const result = await callJwt({
      token: { sub: 'user-1' },
      user: {
        id: 'user-1',
        webCredentialProof: {
          version: 1,
          userId: 'user-1',
          authSessionId: 'historical-child',
          generation: 0,
          authenticatedAt: null,
          linkGuarded: false,
          requiresAccountCutoff: true,
        },
      },
      account: { provider: 'google', type: 'oauth', providerAccountId: 'provider-subject' },
    });
    expect(result).toMatchObject({ authSessionId: 'historical-child', legacy_no_sid: true, gen: 0 });
    expect(result.auth_time).toBeUndefined();
  });

  // Profile-claim caching (the perf change): the jwt callback fetches
  // avatar/display name and stamps them on the token so the session callback
  // reads them for free.
  it('caches userProfiles avatar/displayName onto the token on a first (uncached) read', async () => {
    mockDbLimit.mockResolvedValue([{ avatarUrl: 'https://cdn.example.com/a.jpg', displayName: 'jojo' }]);

    const result = await callJwt({ token: { sub: 'user-1' } });

    expect(mockDbSelect).toHaveBeenCalledTimes(1);
    expect(result.profileAvatarUrl).toBe('https://cdn.example.com/a.jpg');
    expect(result.profileDisplayName).toBe('jojo');
    expect(result.profileClaimsRefreshedAt).toEqual(expect.any(Number));
  });

  it('caches null claims (not undefined) at sign-in when the new user has no profile row yet', async () => {
    // events.createUser inserts an empty userProfiles row for OAuth users, but a
    // brand-new credentials user can reach the jwt callback before any row
    // exists — the query returns []. Cache null so the session callback falls
    // back to the provider-supplied name/image instead of re-querying forever.
    mockDbLimit.mockResolvedValue([]);

    const result = await callJwt({ token: { sub: 'new-user' }, user: { id: 'new-user', email: 'new@example.com' } });

    // One read for the sign-in's cutoff generation, one for the profile.
    expect(mockDbSelect).toHaveBeenCalledTimes(2);
    expect(result.profileAvatarUrl).toBeNull();
    expect(result.profileDisplayName).toBeNull();
    expect(result.profileClaimsRefreshedAt).toEqual(expect.any(Number));
  });

  it('does NOT re-query the DB when the cached claims are still within the TTL', async () => {
    const result = await callJwt({
      token: {
        sub: 'user-1',
        authSessionId: 'login-1',
        profileAvatarUrl: 'https://cdn.example.com/a.jpg',
        profileDisplayName: 'jojo',
        profileClaimsRefreshedAt: Date.now(),
      },
    });

    expect(mockDbSelect).not.toHaveBeenCalled();
    // Cached claims survive untouched.
    expect(result.profileDisplayName).toBe('jojo');
  });

  it('re-queries the DB when the cached claims have aged past the TTL', async () => {
    mockDbLimit.mockResolvedValue([{ avatarUrl: null, displayName: 'renamed' }]);

    const result = await callJwt({
      token: {
        sub: 'user-1',
        authSessionId: 'login-1',
        profileDisplayName: 'stale',
        // 6 minutes ago — past the 5-minute TTL.
        profileClaimsRefreshedAt: Date.now() - 6 * 60 * 1000,
      },
    });

    expect(mockDbSelect).toHaveBeenCalledTimes(1);
    expect(result.profileDisplayName).toBe('renamed');
    expect(result.profileAvatarUrl).toBeNull();
  });

  it('force-refreshes on an explicit session update() even when the cache is fresh', async () => {
    mockDbLimit.mockResolvedValue([{ avatarUrl: null, displayName: 'edited-just-now' }]);

    const result = await callJwt({
      token: {
        sub: 'user-1',
        authSessionId: 'login-1',
        profileDisplayName: 'old',
        profileClaimsRefreshedAt: Date.now(),
      },
      trigger: 'update',
    });

    expect(mockDbSelect).toHaveBeenCalledTimes(1);
    expect(result.profileDisplayName).toBe('edited-just-now');
  });

  it('keeps the previously cached claims when the profile refresh query throws', async () => {
    mockDbLimit.mockRejectedValue(new Error('DB exploded'));

    const result = await callJwt({
      token: {
        sub: 'user-1',
        authSessionId: 'login-1',
        profileDisplayName: 'kept',
        profileClaimsRefreshedAt: Date.now() - 6 * 60 * 1000,
      },
    });

    // Refresh failed → prior claims stand, and the token read still succeeds.
    expect(result.profileDisplayName).toBe('kept');
    expect(result.authSessionId).toBe('login-1');
  });
});

// =============================================================================
// CredentialsProvider authorize — email/password
// =============================================================================

// We need to reach into the providers array to grab the authorize function.
// authOptions.providers is typed as Provider[], but the CredentialsProvider
// object exposes an `authorize` method.

type CredentialProviderLike = {
  id?: string;
  authorize?: (credentials: Record<string, string> | undefined) => Promise<{
    id: string;
    email: string | null;
    name: string | null;
    image: string | null;
  } | null>;
};

function getEmailCredentialsProvider(): CredentialProviderLike {
  const providers = authOptions.providers as CredentialProviderLike[];
  // The email/password provider is the one without an explicit id ('credentials' is the default)
  // In the actual implementation it's the last one added and has no explicit id override.
  // We identify it by checking which authorize function queries userCredentials (password hash).
  // For test purposes, just grab the provider at the expected index.
  // providers: [native-oauth, email-password] (OAuth providers absent in test env)
  const emailProvider = providers.find((p) => p.id === undefined || p.id === 'credentials');
  if (!emailProvider) {
    throw new Error('Could not find email credentials provider');
  }
  return emailProvider;
}

function getNativeOAuthProvider(): CredentialProviderLike {
  const providers = authOptions.providers as CredentialProviderLike[];
  const nativeProvider = providers.find((p) => (p as { id?: string }).id === 'native-oauth');
  if (!nativeProvider) {
    throw new Error('Could not find native-oauth provider');
  }
  return nativeProvider;
}

describe('CredentialsProvider.authorize — email/password', () => {
  const storedUser = { id: 'user-1', email: 'user@example.com', name: 'Test', image: null };

  beforeEach(() => {
    vi.clearAllMocks();
    lookup.stored = [];
  });

  it('returns null when credentials are missing', async () => {
    const provider = getEmailCredentialsProvider();
    const result = await provider.authorize?.(undefined);
    expect(result).toBeNull();
  });

  it('returns null when email is missing', async () => {
    const provider = getEmailCredentialsProvider();
    const result = await provider.authorize?.({ password: 'pass' });
    expect(result).toBeNull();
  });

  it('returns null when password is missing', async () => {
    const provider = getEmailCredentialsProvider();
    const result = await provider.authorize?.({ email: 'user@example.com' });
    expect(result).toBeNull();
  });

  // An unknown address, an OAuth-only account, an address several accounts share
  // in other capitals and a wrong password must cost the same: one query, then
  // one bcrypt comparison at the stored cost. Answering any of them sooner tells
  // a caller which addresses have accounts.
  it.each([
    ['an unknown address', [], ABSENT_PASSWORD_HASH],
    ['an account with no password (OAuth only)', [{ ...storedUser, passwordHash: null }], ABSENT_PASSWORD_HASH],
    ['a wrong password', [{ ...storedUser, passwordHash: '$2a$12$hashed' }], '$2a$12$hashed'],
    [
      'an address two accounts share in other capitals',
      [
        { ...storedUser, id: 'upper', email: 'USER@example.com', passwordHash: '$2a$12$upper' },
        { ...storedUser, id: 'title', email: 'User@example.com', passwordHash: '$2a$12$title' },
      ],
      ABSENT_PASSWORD_HASH,
    ],
  ])('rejects %s after one query and one bcrypt comparison', async (_case, rows: StoredAccount[], comparedHash) => {
    lookup.stored = rows;
    mockBcryptCompare.mockResolvedValue(false);

    const provider = getEmailCredentialsProvider();
    const result = await provider.authorize?.({ email: 'user@example.com', password: 'submitted' });

    expect(result).toBeNull();
    expect(findAccountsByEmail).toHaveBeenCalledTimes(1);
    expect(mockDbSelect).not.toHaveBeenCalled();
    expect(mockBcryptCompare).toHaveBeenCalledTimes(1);
    expect(mockBcryptCompare).toHaveBeenCalledWith('submitted', comparedHash);
  });

  it('never signs in an account with no password, even if the stand-in comparison passed', async () => {
    lookup.stored = [{ ...storedUser, passwordHash: null }];
    mockBcryptCompare.mockResolvedValue(true);

    const provider = getEmailCredentialsProvider();
    expect(await provider.authorize?.({ email: 'user@example.com', password: 'submitted' })).toBeNull();
  });

  it('never signs in either account of an ambiguous address, even if the stand-in comparison passed', async () => {
    lookup.stored = [
      { ...storedUser, id: 'upper', email: 'USER@example.com', passwordHash: '$2a$12$upper' },
      { ...storedUser, id: 'title', email: 'User@example.com', passwordHash: '$2a$12$title' },
    ];
    mockBcryptCompare.mockResolvedValue(true);

    const provider = getEmailCredentialsProvider();
    expect(await provider.authorize?.({ email: 'user@example.com', password: 'submitted' })).toBeNull();
  });

  describe('a mixed-case stored address (BA-02)', () => {
    const mixedCase = { id: 'mixed', email: 'Mixed.Case@Example.test', name: 'Mixed', image: null };

    it.each([
      ['exactly as stored', 'Mixed.Case@Example.test'],
      ['in lowercase', 'mixed.case@example.test'],
      ['in capitals', 'MIXED.CASE@EXAMPLE.TEST'],
    ])('signs in when the climber types it %s', async (_case, typed) => {
      lookup.stored = [{ ...mixedCase, passwordHash: '$2a$12$mixed' }];
      mockBcryptCompare.mockImplementation(async (password: string, hash: string) => {
        return password === 'correctpass' && hash === '$2a$12$mixed';
      });

      const provider = getEmailCredentialsProvider();
      const result = await provider.authorize?.({ email: typed, password: 'correctpass' });

      expect(result).toEqual(mixedCase);
      expect(mockBcryptCompare).toHaveBeenCalledTimes(1);
    });

    it('signs in the group member typed exactly as stored and compares only its password', async () => {
      lookup.stored = [
        { ...mixedCase, passwordHash: '$2a$12$mixed' },
        { ...mixedCase, id: 'sibling', email: 'mixed.case@example.test', passwordHash: '$2a$12$sibling' },
      ];
      mockBcryptCompare.mockResolvedValue(true);

      const provider = getEmailCredentialsProvider();
      const result = await provider.authorize?.({ email: 'mixed.case@example.test', password: 'pw' });

      expect(result).toEqual({ ...mixedCase, id: 'sibling', email: 'mixed.case@example.test' });
      expect(mockBcryptCompare.mock.calls).toEqual([['pw', '$2a$12$sibling']]);
    });
  });

  describe('rows storing the very same text', () => {
    const twins: StoredAccount[] = [
      { ...storedUser, id: 'twin-a', passwordHash: '$2a$12$a' },
      { ...storedUser, id: 'twin-b', passwordHash: '$2a$12$b' },
    ];

    it('signs in the one whose password matches', async () => {
      lookup.stored = twins;
      mockBcryptCompare.mockImplementation(async (_password: string, hash: string) => hash === '$2a$12$b');

      const provider = getEmailCredentialsProvider();
      const result = await provider.authorize?.({ email: 'user@example.com', password: 'pw' });

      expect(result).toEqual({ ...storedUser, id: 'twin-b' });
    });

    it('refuses when the password matches both, rather than picking one', async () => {
      lookup.stored = twins;
      mockBcryptCompare.mockResolvedValue(true);

      const provider = getEmailCredentialsProvider();
      expect(await provider.authorize?.({ email: 'user@example.com', password: 'pw' })).toBeNull();
    });
  });

  it('returns user object when credentials are valid', async () => {
    const user = { id: 'user-1', email: 'user@example.com', name: 'Test User', image: null };
    lookup.stored = [{ ...user, passwordHash: '$2a$12$hashed' }];
    mockBcryptCompare.mockResolvedValue(true);

    const provider = getEmailCredentialsProvider();
    const result = await provider.authorize?.({
      email: 'user@example.com',
      password: 'correctpass',
    });

    expect(result).toEqual({
      id: 'user-1',
      email: 'user@example.com',
      name: 'Test User',
      image: null,
    });
    expect(mockBcryptCompare).toHaveBeenCalledWith('correctpass', '$2a$12$hashed');
  });
});

// =============================================================================
// CredentialsProvider authorize — native-oauth (transfer token)
// =============================================================================

describe('CredentialsProvider.authorize — native-oauth', () => {
  const spentMarker = { identifier: 'ba03-web-auth:abc', token: 'abc', expires: new Date('2026-04-03T12:07:05Z') };
  const mockClaimReturning = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();

    mockNativeOAuthTransferSpentMarker.mockReturnValue(spentMarker);
    mockClaimReturning.mockResolvedValue([{ token: spentMarker.token }]);
    mockDbInsertValues.mockImplementation(() => ({
      onConflictDoNothing: vi.fn(() => ({ returning: mockClaimReturning })),
    }));

    mockDbSelect.mockReturnValue({ from: mockDbFrom });
    mockDbFrom.mockReturnValue({ where: mockDbWhere });
    mockDbWhere.mockReturnValue({ limit: mockDbLimit });
    mockDbLimit.mockResolvedValue([]);
  });

  afterEach(() => {
    mockDbInsertValues.mockImplementation(() => ({ onConflictDoNothing: vi.fn().mockResolvedValue(undefined) }));
  });

  it('returns null when transferToken is missing', async () => {
    const provider = getNativeOAuthProvider();
    const result = await provider.authorize?.(undefined);
    expect(result).toBeNull();
  });

  it('returns null when transferToken is empty string', async () => {
    const provider = getNativeOAuthProvider();
    const result = await provider.authorize?.({ transferToken: '' });
    expect(result).toBeNull();
  });

  it('returns null when token verification fails', async () => {
    mockVerifyNativeOAuthTransferToken.mockReturnValue(null);

    const provider = getNativeOAuthProvider();
    const result = await provider.authorize?.({ transferToken: 'invalid.token' });
    expect(result).toBeNull();
  });

  it('returns null when user not found in DB', async () => {
    mockVerifyNativeOAuthTransferToken.mockReturnValue({ userId: 'user-99', nextPath: '/' });
    mockDbLimit.mockResolvedValue([]);

    const provider = getNativeOAuthProvider();
    const result = await provider.authorize?.({ transferToken: 'valid.token' });
    expect(result).toBeNull();
  });

  it('returns user object when token is valid and user exists', async () => {
    const user = { id: 'user-1', email: 'user@example.com', name: 'Test', image: '/img.png' };
    mockVerifyNativeOAuthTransferToken.mockReturnValue({ userId: 'user-1', nextPath: '/feed' });
    mockDbLimit.mockResolvedValue([user]);

    const provider = getNativeOAuthProvider();
    const result = await provider.authorize?.({ transferToken: 'valid.token' });

    expect(result).toEqual({
      id: 'user-1',
      email: 'user@example.com',
      name: 'Test',
      image: '/img.png',
      nativeOAuthSourceGeneration: 0,
    });
    expect(mockDbInsertValues).toHaveBeenCalledWith(spentMarker);
  });

  it('refuses a transfer token that was already spent', async () => {
    const user = { id: 'user-1', email: 'user@example.com', name: 'Test', image: '/img.png' };
    mockVerifyNativeOAuthTransferToken.mockReturnValue({ userId: 'user-1', nextPath: '/feed' });
    mockDbLimit.mockResolvedValue([user]);
    mockClaimReturning.mockResolvedValue([]);

    const provider = getNativeOAuthProvider();
    expect(await provider.authorize?.({ transferToken: 'valid.token' })).toBeNull();
    expect(mockDbInsertValues).toHaveBeenCalledWith(spentMarker);
  });

  it('refuses when no spent marker can be derived', async () => {
    const user = { id: 'user-1', email: 'user@example.com', name: 'Test', image: '/img.png' };
    mockVerifyNativeOAuthTransferToken.mockReturnValue({ userId: 'user-1', nextPath: '/feed' });
    mockDbLimit.mockResolvedValue([user]);
    mockNativeOAuthTransferSpentMarker.mockReturnValue(null);

    const provider = getNativeOAuthProvider();
    expect(await provider.authorize?.({ transferToken: 'valid.token' })).toBeNull();
    expect(mockDbInsertValues).not.toHaveBeenCalled();
  });
});

// =============================================================================
// redirect callback — cross-subdomain sign-in/sign-out resolution
// =============================================================================

type RedirectParams = Parameters<NonNullable<NonNullable<typeof authOptions.callbacks>['redirect']>>[0];

async function callRedirect(params: RedirectParams): Promise<string> {
  const callback = authOptions.callbacks?.redirect;
  if (!callback) {
    throw new Error('redirect callback not defined');
  }
  return callback(params);
}

describe('authOptions.callbacks.redirect', () => {
  // NEXT_PUBLIC_APP_URL is unset in tests, so the app allow-list resolves to its
  // prod default (https://app.boardsesh.com).
  const BASE_URL = 'https://www.boardsesh.com';

  it('prefixes a relative url with baseUrl (NextAuth default)', async () => {
    expect(await callRedirect({ url: '/app', baseUrl: BASE_URL })).toBe(`${BASE_URL}/app`);
  });

  it('returns a same-origin (www) url unchanged', async () => {
    expect(await callRedirect({ url: `${BASE_URL}/app/play`, baseUrl: BASE_URL })).toBe(`${BASE_URL}/app/play`);
  });

  it('keeps a same-origin url when NEXTAUTH_URL (baseUrl) carries a trailing slash', async () => {
    // A trailing-slash NEXTAUTH_URL makes baseUrl `https://www.boardsesh.com/`,
    // which never equals `new URL(url).origin` — a literal string compare would
    // wrongly collapse this same-origin redirect to the base and strip the path.
    expect(await callRedirect({ url: `${BASE_URL}/app/play`, baseUrl: `${BASE_URL}/` })).toBe(`${BASE_URL}/app/play`);
  });

  it('allows the standalone app origin so a cross-subdomain sign-out confirms', async () => {
    const appCallback = 'https://app.boardsesh.com/app';
    expect(await callRedirect({ url: appCallback, baseUrl: BASE_URL })).toBe(appCallback);
  });

  it('allows a numbered app preview origin', async () => {
    const previewCallback = 'https://7.app.boardsesh.com/app';
    expect(await callRedirect({ url: previewCallback, baseUrl: BASE_URL })).toBe(previewCallback);
  });

  it('returns Google and Apple sign-in to the flat PR app origin and original route', async () => {
    const previewCallback = 'https://pr-123.boardsesh.com/auth/callback?next=%2Fclimbs';
    expect(await callRedirect({ url: previewCallback, baseUrl: BASE_URL })).toBe(previewCallback);
  });

  it.each([
    'http://pr-123.boardsesh.com/climbs',
    'https://pr-0.boardsesh.com/climbs',
    'https://pr-0123.boardsesh.com/climbs',
    'https://pr-example.boardsesh.com/climbs',
    'https://pr-123.boardsesh.com.evil.com/climbs',
    'https://evil-pr-123.boardsesh.com/climbs',
    'https://pr-123.boardsesh.com:8443/climbs',
    'https://pr-123.boardsesh.com@evil.com/climbs',
  ])('refuses an untrusted preview callback %s', async (url) => {
    expect(await callRedirect({ url, baseUrl: BASE_URL })).toBe(BASE_URL);
  });

  it('coerces a disallowed cross-origin url to baseUrl (open-redirect guard)', async () => {
    expect(await callRedirect({ url: 'https://evil.com/app', baseUrl: BASE_URL })).toBe(BASE_URL);
  });

  it('coerces a look-alike suffix origin to baseUrl', async () => {
    expect(await callRedirect({ url: 'https://app.boardsesh.com.evil.com/app', baseUrl: BASE_URL })).toBe(BASE_URL);
  });
});

// =============================================================================
// Shared .boardsesh.com session cookie (cross-subdomain auth)
// =============================================================================
//
// The cookie block is resolved at module load from the env, so each case stubs
// the env, resets the module registry, and re-imports authOptions to read the
// freshly-resolved cookies.

describe('authOptions.cookies — shared .boardsesh.com domain', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  async function loadCookies() {
    const { authOptions: freshOptions } = await import('../auth-options');
    return freshOptions.cookies;
  }

  it('scopes the session token to .boardsesh.com on the production www host (Lax, Secure, __Secure- prefix)', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('NEXTAUTH_URL', 'https://www.boardsesh.com');
    vi.stubEnv('AUTH_COOKIE_DOMAIN', '');
    vi.resetModules();
    const cookies = await loadCookies();

    expect(cookies?.sessionToken?.name).toBe('__Secure-next-auth.session-token');
    expect(cookies?.sessionToken?.options.domain).toBe('.boardsesh.com');
    expect(cookies?.sessionToken?.options.sameSite).toBe('lax');
    expect(cookies?.sessionToken?.options.secure).toBe(true);
    expect(cookies?.sessionToken?.options.httpOnly).toBe(true);
  });

  it('scopes the OAuth-flow cookies to the same parent domain', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('NEXTAUTH_URL', 'https://www.boardsesh.com');
    vi.stubEnv('AUTH_COOKIE_DOMAIN', '');
    vi.resetModules();
    const cookies = await loadCookies();

    expect(cookies?.callbackUrl?.options.domain).toBe('.boardsesh.com');
    expect(cookies?.state?.options.domain).toBe('.boardsesh.com');
    expect(cookies?.nonce?.options.domain).toBe('.boardsesh.com');
    expect(cookies?.pkceCodeVerifier?.options.domain).toBe('.boardsesh.com');
  });

  it('honours an AUTH_COOKIE_DOMAIN override', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    // Stubbed (not merely left ambient) so vi.unstubAllEnvs restores it after
    // applyCanonicalAuthUrl writes the canonical origin into it on import.
    vi.stubEnv('NEXTAUTH_URL', '');
    vi.stubEnv('AUTH_COOKIE_DOMAIN', '.staging.boardsesh.com');
    vi.resetModules();
    const cookies = await loadCookies();

    expect(cookies?.sessionToken?.options.domain).toBe('.staging.boardsesh.com');
    expect(cookies?.callbackUrl?.options.domain).toBe('.staging.boardsesh.com');
  });

  it('sets NO cookie domain on a Vercel preview — secure context, but not the prod host', async () => {
    // isSecureCookieContext() is true whenever VERCEL_URL is set, but a
    // `Domain=.boardsesh.com` Set-Cookie from a *.vercel.app response is
    // rejected by the browser. The domain must key on the serving host, not on
    // the secure flag, or preview logins silently never store a cookie.
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('VERCEL_URL', 'boardsesh-abc123-marcodejonghs-projects.vercel.app');
    vi.stubEnv('NEXTAUTH_URL', '');
    vi.stubEnv('AUTH_COOKIE_DOMAIN', '');
    vi.resetModules();
    const cookies = await loadCookies();

    expect(cookies?.sessionToken?.name).toBe('__Secure-next-auth.session-token');
    expect(cookies?.sessionToken?.options.secure).toBe(true);
    expect(cookies?.sessionToken?.options.domain).toBeUndefined();
    expect(cookies?.callbackUrl?.options.domain).toBeUndefined();
  });

  it('sets NO cookie domain on a homelab preview host running unmerged PR code', async () => {
    vi.stubEnv('VERCEL_ENV', '');
    vi.stubEnv('VERCEL_URL', '');
    vi.stubEnv('NEXTAUTH_URL', 'https://42.preview.boardsesh.com');
    vi.stubEnv('AUTH_COOKIE_DOMAIN', '');
    vi.resetModules();
    const cookies = await loadCookies();

    // Secure context (https NEXTAUTH_URL) — but host-only, so a preview
    // login/sign-out can never write or delete the domain-wide prod cookie.
    expect(cookies?.sessionToken?.name).toBe('__Secure-next-auth.session-token');
    expect(cookies?.sessionToken?.options.domain).toBeUndefined();
  });

  it('sets NO cookie domain on localhost/dev — the cookie stays host-only', async () => {
    // Force a non-secure context: no production Vercel env, no https NEXTAUTH_URL,
    // no Vercel URL. A Domain attribute on `localhost` is invalid and would drop
    // the cookie, so it must be undefined here.
    vi.stubEnv('VERCEL_ENV', '');
    vi.stubEnv('VERCEL_URL', '');
    vi.stubEnv('NEXTAUTH_URL', 'http://localhost:3000');
    vi.stubEnv('AUTH_COOKIE_DOMAIN', '');
    vi.resetModules();
    const cookies = await loadCookies();

    expect(cookies?.sessionToken?.name).toBe('next-auth.session-token');
    expect(cookies?.sessionToken?.options.domain).toBeUndefined();
    expect(cookies?.sessionToken?.options.secure).toBe(false);
    expect(cookies?.callbackUrl?.options.domain).toBeUndefined();
  });
});

// =============================================================================
// Canonical auth URL (issue #4227)
// =============================================================================

describe('auth-options module side effect — canonical NEXTAUTH_URL', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it('rewrites a loopback NEXTAUTH_URL before the cookie config is built', async () => {
    // The production state behind #4227: NEXTAUTH_URL points at localhost, so
    // next-auth built redirect_uri=http://localhost:3000/api/auth/callback/google
    // and sessionCookieDomain() returned undefined.
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubEnv('NEXTAUTH_URL', 'http://localhost:3000');
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('AUTH_COOKIE_DOMAIN', '');
    vi.resetModules();

    const { authOptions: freshOptions } = await import('../auth-options');

    expect(process.env.NEXTAUTH_URL).toBe('https://www.boardsesh.com');
    // …and the shared-cookie design comes back with it.
    expect(freshOptions.cookies?.sessionToken?.options.domain).toBe('.boardsesh.com');
    expect(freshOptions.cookies?.sessionToken?.name).toBe('__Secure-next-auth.session-token');
  });

  it('leaves a localhost NEXTAUTH_URL alone in local dev', async () => {
    vi.stubEnv('NEXTAUTH_URL', 'http://localhost:3000');
    vi.stubEnv('VERCEL', '');
    vi.stubEnv('VERCEL_ENV', '');
    vi.stubEnv('VERCEL_URL', '');
    vi.stubEnv('BASE_URL', '');
    vi.stubEnv('AUTH_COOKIE_DOMAIN', '');
    vi.resetModules();

    await import('../auth-options');

    expect(process.env.NEXTAUTH_URL).toBe('http://localhost:3000');
  });
});

// =============================================================================
// Adapter — NextAuth's provider sign-in links and creates by email (BA-02)
// =============================================================================

describe('authOptions.adapter — one account per address in any capitalisation', () => {
  type AdapterUserInput = Extract<
    Parameters<NonNullable<NonNullable<typeof authOptions.adapter>['createUser']>>[0],
    { id: string }
  >;
  const adapter = () => {
    const configured = authOptions.adapter;
    if (!configured?.getUserByEmail || !configured.createUser) {
      throw new Error('adapter not wrapped');
    }
    return { getUserByEmail: configured.getUserByEmail, createUser: configured.createUser };
  };
  const providerProfile = (email: string): AdapterUserInput => ({
    id: 'provider-profile',
    email,
    name: 'Provider Climber',
    emailVerified: null,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    lookup.stored = [];
    mockAdapterGetUser.mockImplementation(async (id: string) => ({ id, email: 'stored', emailVerified: null }));
    mockAdapterCreateUser.mockImplementation(async (user: AdapterUserInput) => ({ ...user, id: 'created' }));
  });

  // NextAuth lowercases the provider email before it asks.
  it('links a Google or Apple sign-in to the account that stores its email in capitals', async () => {
    lookup.stored = [{ id: 'mixed', email: 'Mixed.Case@Example.test' }];

    await adapter().getUserByEmail('mixed.case@example.test');

    expect(mockAdapterGetUser).toHaveBeenCalledWith('mixed');
  });

  it('links to the account storing the address exactly when a sibling has other capitals', async () => {
    lookup.stored = [
      { id: 'mixed', email: 'Mixed.Case@Example.test' },
      { id: 'lower', email: 'mixed.case@example.test' },
    ];

    await adapter().getUserByEmail('mixed.case@example.test');

    expect(mockAdapterGetUser).toHaveBeenCalledWith('lower');
  });

  it('names nobody for an address several accounts share in other capitals', async () => {
    lookup.stored = [
      { id: 'title', email: 'Shared@Example.test' },
      { id: 'upper', email: 'SHARED@EXAMPLE.TEST' },
    ];

    expect(await adapter().getUserByEmail('shared@example.test')).toBeNull();
    expect(mockAdapterGetUser).not.toHaveBeenCalled();
  });

  it('refuses to create another account for an address any account already holds', async () => {
    lookup.stored = [
      { id: 'title', email: 'Shared@Example.test' },
      { id: 'upper', email: 'SHARED@EXAMPLE.TEST' },
    ];

    await expect(adapter().createUser(providerProfile('shared@example.test'))).rejects.toThrow();
    expect(mockAdapterCreateUser).not.toHaveBeenCalled();
  });

  it('creates a new account with the normalized address', async () => {
    await adapter().createUser(providerProfile('New.Climber@Example.test'));

    expect(mockAdapterCreateUser).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'new.climber@example.test', name: 'Provider Climber' }),
    );
  });
});

describe('OAuth registration privacy rollout', () => {
  it.each(['0', '1'])('creates a public account with privacy controls enabled=%s', async (flag) => {
    vi.stubEnv('BOARDSESH_PRIVACY_ENABLED', flag);
    try {
      await authOptions.events?.createUser?.({
        user: { id: 'oauth-rollout-user', email: 'rollout@example.com' },
      });
      // Only the user id: the column defaults make the account public.
      expect(mockDbInsertValues).toHaveBeenLastCalledWith({ userId: 'oauth-rollout-user' });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
