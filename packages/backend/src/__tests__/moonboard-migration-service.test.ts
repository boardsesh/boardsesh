import { beforeEach, expect, it, vi } from 'vite-plus/test';
import { MoonBoardVerificationRejected } from '../services/moonboard-migration-verifier';
const { link, rate } = vi.hoisted(() => ({ link: vi.fn(), rate: vi.fn() }));
vi.mock('@boardsesh/db/moonboard', () => ({
  linkMoonBoardMigrationAccount: link,
  requestMoonBoardMigration: vi.fn(),
  getMoonBoardMigrationStatus: vi.fn(),
  cancelMoonBoardMigration: vi.fn(),
  disconnectMoonBoardMigrationAccount: vi.fn(),
}));
vi.mock('@boardsesh/db/client', () => ({ createPool: vi.fn() }));
vi.mock('../utils/redis-rate-limiter', () => ({ consumeRateLimitRedis: rate }));
import { admitMoonBoardLinkAttempt, createMoonBoardMigrationService } from '../services/moonboard-migration';
beforeEach(() => {
  vi.clearAllMocks();
});
it('verifies before encrypting/storing and passes only verified identity without requesting work', async () => {
  const client = {} as never;
  const verify = vi.fn().mockResolvedValue({ accountId: 'verified', username: 'canonical' });
  const admit = vi.fn().mockResolvedValue(undefined);
  const encrypt = vi.fn((value) => `cipher:${value}`);
  const service = createMoonBoardMigrationService({
    client: () => client,
    verifyCredentials: verify,
    admitLinkAttempt: admit,
    encryptCredential: encrypt,
  });
  await service.link('user', 'submitted', 'password');
  expect(admit).toHaveBeenCalledWith('user', 'submitted');
  expect(verify).toHaveBeenCalledWith('submitted', 'password');
  expect(link).toHaveBeenCalledWith(client, 'user', {
    accountId: 'verified',
    username: 'canonical',
    encryptedUsername: 'cipher:submitted',
    encryptedPassword: 'cipher:password',
  });
});
it('verifier failure or invalid identity stores nothing', async () => {
  const verify = vi.fn().mockRejectedValue(new Error('private'));
  const encrypt = vi.fn();
  const service = createMoonBoardMigrationService({
    client: () => ({}) as never,
    verifyCredentials: verify,
    admitLinkAttempt: async () => {},
    encryptCredential: encrypt,
  });
  await expect(service.link('user', 'name', 'password')).rejects.toThrow('private');
  verify.mockResolvedValue({ accountId: 42, username: 'name' });
  await expect(service.link('user', 'name', 'password')).rejects.toBeInstanceOf(MoonBoardVerificationRejected);
  expect(link).not.toHaveBeenCalled();
  expect(encrypt).not.toHaveBeenCalled();
});
it('charges user and hashed normalized account limits before login and blocks immediate retry', async () => {
  const identity = `synthetic-${Math.random()}`;
  await admitMoonBoardLinkAttempt(identity, `${identity}@example.test`);
  expect(rate).toHaveBeenCalledTimes(4);
  expect(JSON.stringify(rate.mock.calls)).not.toContain(identity);
  await expect(admitMoonBoardLinkAttempt(identity, `${identity}@example.test`)).rejects.toThrow('Rate limit exceeded');
});
