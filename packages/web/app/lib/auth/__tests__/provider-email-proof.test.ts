// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const database = vi.hoisted(() => ({
  holders: vi.fn(),
  lock: vi.fn(),
  record: vi.fn(),
  insert: vi.fn(),
  locked: vi.fn(),
  getUser: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@boardsesh/db/queries/account-email', async () => ({
  ...(await import('@boardsesh/db/queries/account-email-policy')),
  lockAccountEmailKey: database.lock,
  registrationEmailHolders: database.holders,
  recordAccountEmailProof: database.record,
}));
vi.mock('@/app/lib/db/db', () => ({
  getDb: () => ({
    transaction: (run: (transaction: unknown) => Promise<unknown>) =>
      run({
        insert: () => ({ values: database.insert }),
        select: () => ({ from: () => ({ where: () => ({ for: database.locked }) }) }),
      }),
  }),
}));
import { providerVerifiedAddress } from '../provider-email-proof.server';
import { withProviderEmailProof } from '../oauth-link-guard.server';

const email = 'climber@example.test';
const user = { id: 'owner', email, emailVerified: null };
const account = { type: 'oauth', provider: 'google', providerAccountId: 'stable-subject' } as const;
const profile = { sub: account.providerAccountId, email: 'Climber@EXAMPLE.TEST', email_verified: true };
const link = { ...account, userId: user.id };
const base: Parameters<typeof withProviderEmailProof>[0] = {
  providers: [],
  callbacks: { signIn: async () => true },
  adapter: { getUser: database.getUser },
};

beforeEach(() => {
  vi.stubEnv('ACCOUNT_EMAIL_VERIFICATION', 'required');
  database.holders.mockResolvedValue([user]);
  database.record.mockResolvedValue(true);
  database.getUser.mockResolvedValue(user);
  database.locked.mockResolvedValue([user]);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe('provider proof is bound to the validated subject and email', () => {
  it.each([
    ['google', true],
    ['apple', 'true'],
  ] as const)('accepts the %s assertion', (provider, email_verified) => {
    const callback = { ...profile, email_verified };
    expect(providerVerifiedAddress(callback, { ...account, provider }, email)).toEqual({
      provider,
      subject: account.providerAccountId,
      email,
    });
  });
  it.each([
    undefined,
    { ...profile, sub: 'another-subject' },
    { ...profile, email: 'changed@example.test' },
    { ...profile, email_verified: false },
    { ...profile, email_verified: 'false' },
    { ...profile, email_verified: '1' },
    { sub: profile.sub, email },
  ])('does not infer proof from a missing or unrelated claim', (assertion) => {
    expect(providerVerifiedAddress(assertion, account, email)).toBeNull();
  });
});

describe('legacy web provider callbacks', () => {
  it('leaves the old callback unchanged outside required mode', () => {
    vi.stubEnv('ACCOUNT_EMAIL_VERIFICATION', 'legacy');
    expect(withProviderEmailProof(base)).toBe(base);
  });
  it('rechecks the sole owner under the address lock before linking', async () => {
    const options = withProviderEmailProof(base);
    await options.callbacks!.signIn!({ user, account, profile });
    await expect(options.adapter!.getUserByEmail!(email)).resolves.toBe(user);
    await options.adapter!.linkAccount!(link);
    expect(database.lock).toHaveBeenCalledWith(expect.anything(), email);
    expect(database.lock.mock.invocationCallOrder[0]).toBeLessThan(database.holders.mock.invocationCallOrder[1]);
    expect(database.record).toHaveBeenCalledWith(expect.anything(), user.id, email, 'google');
    expect(database.insert).toHaveBeenCalledWith(link);
  });
  it('gives an existing account no new-account receipt on first provider sign-in', async () => {
    const jwt = vi.fn().mockResolvedValue({});
    const options = withProviderEmailProof({ ...base, callbacks: { ...base.callbacks, jwt } });
    await options.callbacks!.signIn!({ user, account, profile });
    await options.adapter!.getUserByEmail!(email);
    await options.adapter!.linkAccount!(link);
    await options.callbacks!.jwt!({ user, account, profile, token: {}, isNewUser: true });
    expect(jwt).toHaveBeenCalledWith(expect.objectContaining({ isNewUser: false }));
  });
  it('refuses a second owner created after lookup', async () => {
    const options = withProviderEmailProof(base);
    await options.callbacks!.signIn!({ user, account, profile });
    await options.adapter!.getUserByEmail!(email);
    database.holders.mockResolvedValue([user, { ...user, id: 'other' }]);
    await expect(options.adapter!.linkAccount!(link)).rejects.toThrow('changed before linking');
    expect(database.insert).not.toHaveBeenCalled();
    expect(database.record).not.toHaveBeenCalled();
  });
  it.each([
    ['provider_email', 'finding the account of an email', database.holders, 'getUserByEmail'],
    ['provider_account', 'creating an account', database.holders, 'createUser'],
    ['provider_account', 'linking a login', database.lock, 'linkAccount'],
    ['provider_account', 'marking a returning owner', database.locked, 'jwt'],
  ] as const)('answers one code word and logs the step %s when %s fails', async (step, _label, query, method) => {
    const printed = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const options = withProviderEmailProof(base);
    await options.callbacks!.signIn!({ user, account, profile });
    query.mockRejectedValue(new Error('Failed query: select 1'));
    const run = {
      getUserByEmail: async () => options.adapter!.getUserByEmail!(email),
      createUser: async () => options.adapter!.createUser!(user),
      linkAccount: async () => options.adapter!.linkAccount!(link),
      jwt: async () => options.callbacks!.jwt!({ user, account, profile, token: {} }),
    }[method];
    await expect(run()).rejects.toThrow(/^AuthBackendUnavailable$/);
    expect(printed.mock.calls).toEqual([[JSON.stringify({ event: 'auth_sign_in_unavailable', step })]]);
  });
  it('never reuses proof from another callback or another provider subject', async () => {
    const options = withProviderEmailProof(base);
    await options.callbacks!.signIn!({ user, account, profile });
    await expect(withProviderEmailProof(base).adapter!.linkAccount!(link)).rejects.toThrow('Missing');
    await expect(options.adapter!.linkAccount!({ ...link, providerAccountId: 'other' })).rejects.toThrow('Missing');
    expect(database.insert).not.toHaveBeenCalled();
  });
  it.each(['required', 'drain', 'optional'])(
    'checks the final linked subject before marking a returning owner in %s',
    async (mode) => {
      vi.stubEnv('ACCOUNT_EMAIL_VERIFICATION', mode);
      vi.stubEnv('ACCOUNT_EMAIL_SIGNUP_REQUIRED_FROM', '2020-01-01T00:00:00Z');
      const options = withProviderEmailProof(base);
      await options.callbacks!.signIn!({ user, account, profile });
      await options.callbacks!.jwt!({ user, account, profile, token: {} });
      expect(database.record).toHaveBeenCalledWith(expect.anything(), user.id, email, 'google');
      database.locked.mockResolvedValue([{ id: 'other' }]);
      await expect(options.callbacks!.jwt!({ user, account, profile, token: {} })).rejects.toThrow(
        'changed before sign-in',
      );
      expect(database.record).toHaveBeenCalledTimes(1);
    },
  );
  it('keeps returning subjects usable without proving a changed address', async () => {
    const options = withProviderEmailProof(base);
    const updated = { ...user, email: 'changed@example.test' };
    expect(await options.callbacks!.signIn!({ user: updated, account, profile })).toBe(true);
    await options.callbacks!.jwt!({ user: updated, account, profile, token: {} });
    expect(database.record).not.toHaveBeenCalled();
  });
});
