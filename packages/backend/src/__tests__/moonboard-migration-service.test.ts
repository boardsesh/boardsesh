import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test';
import { decrypt, decryptMoonBoardCredential, decryptWithSecret } from '@boardsesh/crypto';
import { MoonBoardVerificationRejected } from '../services/moonboard-migration-verifier';
import { MoonBoardCredentialKeyUnavailable } from '../services/moonboard-credential-key';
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
const MOONBOARD_KEY = 'moonboard-service-test-only-key';
const SHARED_KEY = 'shared-service-test-only-key';
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('AURORA_CREDENTIALS_SECRET', SHARED_KEY);
  vi.stubEnv('MOONBOARD_CREDENTIALS_SECRET', MOONBOARD_KEY);
});
afterEach(() => {
  vi.unstubAllEnvs();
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
it('stores credentials encrypted with the MoonBoard key, never the shared key', async () => {
  const service = createMoonBoardMigrationService({
    client: () => ({}) as never,
    verifyCredentials: vi.fn().mockResolvedValue({ accountId: 'verified', username: 'canonical' }),
    admitLinkAttempt: async () => {},
  });
  await service.link('user', 'moon-user', 'moon-password');
  const stored = link.mock.calls[0][2] as { encryptedUsername: string; encryptedPassword: string };
  expect(stored.encryptedUsername).not.toContain('moon-user');
  expect(stored.encryptedPassword).not.toContain('moon-password');
  expect(decryptMoonBoardCredential(stored.encryptedUsername)).toBe('moon-user');
  expect(decryptWithSecret(MOONBOARD_KEY, stored.encryptedPassword)).toBe('moon-password');
  expect(() => decrypt(stored.encryptedPassword)).toThrow();
  expect(() => decryptWithSecret(SHARED_KEY, stored.encryptedUsername)).toThrow();
});
it.each([
  ['missing', undefined],
  ['empty', ''],
  ['equal to the shared key', SHARED_KEY],
])('fails closed before any login when the MoonBoard key is %s', async (_label, value) => {
  if (value === undefined) {
    delete process.env.MOONBOARD_CREDENTIALS_SECRET;
  } else {
    vi.stubEnv('MOONBOARD_CREDENTIALS_SECRET', value);
  }
  const verify = vi.fn();
  const admit = vi.fn();
  const service = createMoonBoardMigrationService({
    client: () => ({}) as never,
    verifyCredentials: verify,
    admitLinkAttempt: admit,
  });
  await expect(service.link('user', 'moon-user', 'moon-password')).rejects.toBeInstanceOf(
    MoonBoardCredentialKeyUnavailable,
  );
  expect(admit).not.toHaveBeenCalled();
  expect(verify).not.toHaveBeenCalled();
  expect(link).not.toHaveBeenCalled();
});
