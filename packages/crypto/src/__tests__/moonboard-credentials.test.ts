import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  decrypt,
  decryptMoonBoardCredential,
  decryptWithSecret,
  encrypt,
  encryptMoonBoardCredential,
  encryptWithSecret,
} from '../crypto';
import { getMoonBoardCredentialsSecret, MOONBOARD_ENV_VAR_NAME } from '../env';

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
    if (value === undefined) delete process.env[MOONBOARD_ENV_VAR_NAME];
    else vi.stubEnv(MOONBOARD_ENV_VAR_NAME, value);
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

  it('rejects an empty explicit secret', () => {
    expect(() => encryptWithSecret('', 'text')).toThrow('non-empty');
    expect(() => decryptWithSecret('', 'text')).toThrow('non-empty');
  });
});
