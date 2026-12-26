// @vitest-environment node
import { drizzle } from 'drizzle-orm/pg-proxy';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';

vi.mock('server-only', () => ({}));

const { database, findAccounts } = vi.hoisted(() => ({
  database: { client: undefined as unknown },
  findAccounts: vi.fn(),
}));
vi.mock('@/app/lib/db/db', () => ({ getDb: () => database.client }));
vi.mock('@boardsesh/db/queries/account-email', async (importOriginal) => {
  const original = await importOriginal<typeof import('@boardsesh/db/queries/account-email')>();
  return { ...original, findAccountsByEmail: findAccounts.mockImplementation(original.findAccountsByEmail) };
});
vi.mock('../native-oauth-transfer', () => ({
  verifyNativeOAuthTransferToken: () => ({ userId: 'climber', generation: 0 }),
  nativeOAuthTransferSpentMarker: () => ({ identifier: 'spent', token: 'marker', expires: new Date(0) }),
}));

const lostConnection = new Error('No connection to the test database');
let failure: Error = lostConnection;
/** Every query fails the way a real one does: with an error of Drizzle's that holds the whole query. */
const failingClient = drizzle(async () => {
  throw failure;
});
database.client = failingClient;
const { authOptions } = await import('../auth-options');
const { adapter } = authOptions;

const CLIMBER = { id: 'climber', email: 'climber@example.com' };
const NEW_CLIMBER = { ...CLIMBER, emailVerified: null };
const LOGIN = { provider: 'google', type: 'oauth', providerAccountId: 'provider-climber' } as const;
const NEW_LOGIN = { ...LOGIN, userId: CLIMBER.id };

type Authorize = (credentials: Record<string, string>) => Promise<unknown>;

/** The account is found, so the step after it is the one that fails. */
function authorizeNativeOAuthWithAccount(): Promise<unknown> {
  vi.spyOn(failingClient, 'select').mockReturnValueOnce({
    from: () => ({ where: () => ({ limit: async () => [CLIMBER] }) }),
  } as never);
  return authorizeNativeOAuth();
}

async function authorizeNativeOAuth(): Promise<unknown> {
  const provider = authOptions.providers.find((candidate) => candidate.options?.id === 'native-oauth');
  const options = provider?.options as { authorize?: Authorize } | undefined;
  return options?.authorize?.({ transferToken: 'transfer' });
}

async function getUserByFoundEmail() {
  findAccounts.mockResolvedValueOnce({ kind: 'exact', rows: [CLIMBER] });
  return adapter?.getUserByEmail?.(CLIMBER.email);
}

async function createUserWithFreeEmail() {
  findAccounts.mockResolvedValueOnce({ kind: 'none', rows: [] });
  return adapter?.createUser?.(NEW_CLIMBER);
}

async function signInWith(provider: 'google' | 'apple', profile?: { email_verified: boolean }) {
  return authOptions.callbacks?.signIn?.({
    user: CLIMBER,
    account: { ...LOGIN, provider },
    profile: { sub: LOGIN.providerAccountId, ...profile },
  });
}

describe('a sign-in when the database fails', () => {
  const printers = (['warn', 'error'] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => undefined),
  );
  const printedLines = () => printers.flatMap((printer) => printer.mock.calls);

  afterEach(() => {
    failure = lostConnection;
    printers.forEach((printer) => printer.mockClear());
  });

  it.each([
    ['a Google sign-in', 'provider_account', () => signInWith('google')],
    ['an Apple sign-in', 'provider_account', () => signInWith('apple')],
    ['the account of a login', 'provider_account', async () => adapter?.getUserByAccount?.(LOGIN)],
    ['the account of a session', 'provider_account', async () => adapter?.getUser?.(CLIMBER.id)],
    ['the account behind an email', 'provider_email', async () => adapter?.getUserByEmail?.(CLIMBER.email)],
    ['the account of an email we found', 'provider_account', getUserByFoundEmail],
    ['a new account', 'provider_email', async () => adapter?.createUser?.(NEW_CLIMBER)],
    ['a new account with a free email', 'provider_account', createUserWithFreeEmail],
    ['a new login of an account', 'provider_account', async () => adapter?.linkAccount?.(NEW_LOGIN)],
    ['a sign-in handed over by the app', 'native_oauth', authorizeNativeOAuth],
    ['a handed over sign-in that can not be marked as used', 'native_oauth', authorizeNativeOAuthWithAccount],
  ])('names it in one code word and one log line for %s', async (_label, step, signIn) => {
    await expect(signIn()).rejects.toThrow(/^AuthBackendUnavailable$/);
    expect(printedLines()).toEqual([[JSON.stringify({ event: 'auth_sign_in_unavailable', step })]]);
  });

  it.each([
    [
      'the SQLSTATE of a refused query',
      '42501',
      Object.assign(new Error('for climber@example.com'), { code: '42501' }),
    ],
    ['no reason that is not an SQLSTATE', undefined, Object.assign(new Error('refused'), { code: 'ECONNREFUSED' })],
  ])('says why in the line: %s', async (_label, reason, error) => {
    failure = error;
    await expect(signInWith('google')).rejects.toThrow(/^AuthBackendUnavailable$/);
    expect(printedLines()).toEqual([
      [JSON.stringify({ event: 'auth_sign_in_unavailable', step: 'provider_account', reason })],
    ]);
  });

  it('names the class of a mistake in our own code', async () => {
    findAccounts.mockRejectedValueOnce(new TypeError('No climber@example.com to read'));
    await expect(adapter?.getUserByEmail?.(CLIMBER.email)).rejects.toThrow(/^AuthBackendUnavailable$/);
    expect(printedLines()).toEqual([
      [JSON.stringify({ event: 'auth_sign_in_unavailable', step: 'provider_email', reason: 'TypeError' })],
    ]);
  });

  it('goes on with one log line when the email can not be marked as verified', async () => {
    expect(await signInWith('google', { email_verified: true })).toBe(true);
    expect(printedLines()).toEqual([[JSON.stringify({ event: 'auth_email_verified_write_unavailable' })]]);
  });

  it('goes on with one log line when a new climber gets no profile', async () => {
    await authOptions.events?.createUser?.({ user: CLIMBER });
    expect(printedLines()).toEqual([[JSON.stringify({ event: 'auth_profile_create_unavailable' })]]);
  });
});
