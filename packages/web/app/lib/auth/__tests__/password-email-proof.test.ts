import { afterEach, beforeEach, describe, it, vi, expect } from 'vite-plus/test';
import { checkPasswordOwner, passwordEmailAdmission } from '../password-email-proof.server';

const mocks = vi.hoisted(() => ({ lock: vi.fn(), proof: vi.fn(), credential: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@boardsesh/db/queries/account-email', async () => ({
  ...(await import('@boardsesh/db/queries/account-email-policy')),
  accountEmailProof: mocks.proof,
  lockAccountEmailSnapshot: mocks.lock,
}));
vi.mock('@/app/lib/db/db', () => ({
  getDb: () => ({
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ emailVerified: new Date() }] }) }) }),
    transaction: (callback: (transaction: unknown) => Promise<unknown>) =>
      callback({ select: () => ({ from: () => ({ where: () => ({ for: mocks.credential }) }) }) }),
  }),
}));

describe('password signup rollout', () => {
  const cutoff = new Date('2026-12-31T07:00:00Z');
  const account = { id: 'owner', email: 'owner@example.org', passwordAccountCreatedAt: cutoff, confirmed: false };
  beforeEach(() => {
    vi.stubEnv('ACCOUNT_EMAIL_VERIFICATION', 'optional');
    vi.stubEnv('ACCOUNT_EMAIL_SIGNUP_REQUIRED_FROM', cutoff.toISOString());
    vi.stubEnv('EMAIL_VERIFICATION_ENABLED', 'false');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('allows the previous account to sign in voluntarily', async () => {
    const passwordAccountCreatedAt = new Date(cutoff.getTime() - 1);
    expect(await passwordEmailAdmission({ ...account, passwordAccountCreatedAt })).toBe(true);
  });
  it('requires proof starting exactly at the cutoff even with an automatic verification date', async () => {
    expect(await passwordEmailAdmission(account)).toMatch(/verify-request\?error=EmailNotVerified$/);
    expect(await passwordEmailAdmission({ ...account, confirmed: true })).toBe(true);
  });
  it('refuses a password callback missing either the checked account date or proof decision', async () => {
    expect(await passwordEmailAdmission({ ...account, passwordAccountCreatedAt: undefined })).toBe(false);
    expect(await passwordEmailAdmission({ ...account, confirmed: undefined })).toBe(false);
  });
});

describe('legacy password ownership', () => {
  const snapshot = { id: 'user', email: 'user@example.com', passwordHash: 'before' };
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.lock.mockResolvedValue(true);
    mocks.credential.mockResolvedValue([{ hash: 'before' }]);
    mocks.proof.mockResolvedValue({ source: 'reset' });
  });
  it('rejects a password checked before a reset completed without consulting the new proof', async () => {
    mocks.credential.mockResolvedValue([{ hash: 'after' }]);
    expect(await checkPasswordOwner(snapshot)).toBeNull();
    expect(mocks.proof).not.toHaveBeenCalled();
  });
  it('rejects an address changed while bcrypt was running', async () => {
    mocks.lock.mockResolvedValue(false);
    expect(await checkPasswordOwner(snapshot)).toBeNull();
    expect(mocks.credential).not.toHaveBeenCalled();
  });
  it('refuses a password that predates the first provider proof', async () => {
    mocks.proof.mockResolvedValue({ source: 'apple', requiresPasswordReset: true });
    expect(await checkPasswordOwner(snapshot)).toBeNull();
  });
  it('uses the locked proof for the matched credential', async () => {
    expect(await checkPasswordOwner(snapshot)).toBe(true);
    mocks.proof.mockResolvedValue(null);
    expect(await checkPasswordOwner(snapshot)).toBe(false);
  });
});
