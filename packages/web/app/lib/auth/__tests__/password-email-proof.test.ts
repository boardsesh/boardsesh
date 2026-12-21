import { beforeEach, describe, it, vi, expect } from 'vite-plus/test';
import { checkPasswordOwner } from '../password-email-proof.server';

const mocks = vi.hoisted(() => ({ lock: vi.fn(), proof: vi.fn(), credential: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@boardsesh/db/queries/account-email', () => ({
  accountEmailProof: mocks.proof,
  lockAccountEmailSnapshot: mocks.lock,
}));
vi.mock('@/app/lib/db/db', () => ({
  getDb: () => ({
    transaction: (callback: (transaction: unknown) => Promise<unknown>) =>
      callback({ select: () => ({ from: () => ({ where: () => ({ for: mocks.credential }) }) }) }),
  }),
}));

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
