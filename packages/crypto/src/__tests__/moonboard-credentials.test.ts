import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  decrypt,
  decryptMoonBoardCredential,
  decryptWithSecret,
  encrypt,
  encryptMoonBoardCredential,
  encryptWithSecret,
} from '../crypto';
import { getMoonBoardCredentialsSecret, MOONBOARD_DEV_KEY, MOONBOARD_ENV_VAR_NAME } from '../env';

const SHARED_SECRET = 'shared-test-only-secret';
const MOONBOARD_SECRET = 'moonboard-test-only-secret';

// Made once with the pre-change `encrypt` format (fixed IV of 0x07 bytes) and
// secret 'frozen-vector-test-secret'. Proves the shared format did not move.
const FROZEN_SHARED_VECTOR = 'BwcHBwcHBwcHBwcHBwcHB4Ec2b1+d+LT8wPb3dUWm/k+kauECnQ6qQQG/mTxtKUG1PjgmA==';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('shared key (Aurora) behaviour', () => {
  it('still decrypts a value written in the existing format', () => {
    vi.stubEnv('AURORA_CREDENTIALS_SECRET', 'frozen-vector-test-secret');
    expect(decrypt(FROZEN_SHARED_VECTOR)).toBe('climber@example.test');
  });

  it('uses the same format as encryptWithSecret with the shared secret', () => {
    vi.stubEnv('AURORA_CREDENTIALS_SECRET', SHARED_SECRET);
    expect(decryptWithSecret(SHARED_SECRET, encrypt('aurora-user'))).toBe('aurora-user');
    expect(decrypt(encryptWithSecret(SHARED_SECRET, 'aurora-user'))).toBe('aurora-user');
  });

  it('does not need the MoonBoard secret', () => {
    vi.stubEnv('AURORA_CREDENTIALS_SECRET', SHARED_SECRET);
    vi.stubEnv(MOONBOARD_ENV_VAR_NAME, '');
    expect(decrypt(encrypt('aurora-user'))).toBe('aurora-user');
  });
});

describe('MoonBoard credentials', () => {
  it('round-trips with the MoonBoard secret', () => {
    vi.stubEnv('AURORA_CREDENTIALS_SECRET', SHARED_SECRET);
    vi.stubEnv(MOONBOARD_ENV_VAR_NAME, MOONBOARD_SECRET);
    const ciphertext = encryptMoonBoardCredential('moon-password');
    expect(decryptMoonBoardCredential(ciphertext)).toBe('moon-password');
    expect(decryptWithSecret(MOONBOARD_SECRET, ciphertext)).toBe('moon-password');
  });

  it('cannot be read with the shared key, and the shared key cannot read MoonBoard values', () => {
    vi.stubEnv('AURORA_CREDENTIALS_SECRET', SHARED_SECRET);
    vi.stubEnv(MOONBOARD_ENV_VAR_NAME, MOONBOARD_SECRET);
    expect(() => decrypt(encryptMoonBoardCredential('moon-password'))).toThrow();
    expect(() => decryptMoonBoardCredential(encrypt('aurora-password'))).toThrow();
  });

  it('works when the shared key is not set at all', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('AURORA_CREDENTIALS_SECRET', '');
    vi.stubEnv(MOONBOARD_ENV_VAR_NAME, MOONBOARD_SECRET);
    expect(decryptMoonBoardCredential(encryptMoonBoardCredential('moon-user'))).toBe('moon-user');
    expect(() => encrypt('aurora-user')).toThrow('AURORA_CREDENTIALS_SECRET');
  });

  it.each([
    ['unset', undefined],
    ['empty', ''],
    ['whitespace', '   '],
  ])('fails closed when the secret is %s, even in development with the shared key set', (_label, value) => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('AURORA_CREDENTIALS_SECRET', SHARED_SECRET);
    // Stub first so vi.unstubAllEnvs() restores a value from the developer's shell.
    vi.stubEnv(MOONBOARD_ENV_VAR_NAME, value ?? '');
    if (value === undefined) {
      delete process.env[MOONBOARD_ENV_VAR_NAME];
    }
    expect(() => getMoonBoardCredentialsSecret()).toThrow(
      'MOONBOARD_CREDENTIALS_SECRET environment variable is not set',
    );
    expect(() => encryptMoonBoardCredential('moon-user')).toThrow('MOONBOARD_CREDENTIALS_SECRET');
    expect(() => decryptMoonBoardCredential(encrypt('moon-user'))).toThrow('MOONBOARD_CREDENTIALS_SECRET');
  });

  it('rejects a MoonBoard secret equal to the shared key', () => {
    vi.stubEnv('AURORA_CREDENTIALS_SECRET', SHARED_SECRET);
    vi.stubEnv(MOONBOARD_ENV_VAR_NAME, SHARED_SECRET);
    expect(() => encryptMoonBoardCredential('moon-user')).toThrow(
      'MOONBOARD_CREDENTIALS_SECRET must differ from AURORA_CREDENTIALS_SECRET',
    );
  });

  it("rejects the shared key's development default", () => {
    vi.stubEnv('AURORA_CREDENTIALS_SECRET', '');
    vi.stubEnv(MOONBOARD_ENV_VAR_NAME, 'changeme-development-key');
    expect(() => encryptMoonBoardCredential('moon-user')).toThrow('must differ');
  });

  it.each([
    ['a trailing space', `${MOONBOARD_SECRET} `],
    ['a trailing newline', `${MOONBOARD_SECRET}\n`],
    ['a leading tab', `\t${MOONBOARD_SECRET}`],
    ['the shared key plus a trailing newline', `${SHARED_SECRET}\n`],
  ])('rejects a secret with %s', (_label, value) => {
    vi.stubEnv('AURORA_CREDENTIALS_SECRET', SHARED_SECRET);
    vi.stubEnv(MOONBOARD_ENV_VAR_NAME, value);
    expect(() => encryptMoonBoardCredential('moon-user')).toThrow(
      'MOONBOARD_CREDENTIALS_SECRET must not start or end with whitespace',
    );
  });

  it('accepts the public development value only when NODE_ENV is development', () => {
    vi.stubEnv('AURORA_CREDENTIALS_SECRET', SHARED_SECRET);
    vi.stubEnv(MOONBOARD_ENV_VAR_NAME, MOONBOARD_DEV_KEY);
    vi.stubEnv('NODE_ENV', 'development');
    expect(decryptMoonBoardCredential(encryptMoonBoardCredential('moon-user'))).toBe('moon-user');
  });

  it.each([
    ['unset', undefined],
    ['production', 'production'],
    ['test', 'test'],
  ])('rejects the public development value when NODE_ENV is %s', (_label, nodeEnv) => {
    vi.stubEnv('AURORA_CREDENTIALS_SECRET', SHARED_SECRET);
    vi.stubEnv(MOONBOARD_ENV_VAR_NAME, MOONBOARD_DEV_KEY);
    vi.stubEnv('NODE_ENV', nodeEnv ?? '');
    if (nodeEnv === undefined) {
      delete process.env.NODE_ENV;
    }
    expect(() => encryptMoonBoardCredential('moon-user')).toThrow('public development value');
  });

  it('matches the development value the backend ships', () => {
    const backendEnv = readFileSync(new URL('../../../backend/.env.development', import.meta.url), 'utf8');
    expect(backendEnv).toMatch(new RegExp(`^${MOONBOARD_ENV_VAR_NAME}=${MOONBOARD_DEV_KEY}$`, 'm'));
  });

  it('rejects an empty explicit secret', () => {
    expect(() => encryptWithSecret('', 'text')).toThrow('non-empty');
    expect(() => decryptWithSecret('', 'text')).toThrow('non-empty');
  });
});
