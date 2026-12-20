import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  decrypt,
  decryptMoonBoardCredential,
  decryptStravaCredential,
  decryptWithSecret,
  encrypt,
  encryptMoonBoardCredential,
  encryptStravaCredential,
} from '../crypto';
import {
  getStravaCredentialsSecret,
  MOONBOARD_DEV_KEY,
  MOONBOARD_ENV_VAR_NAME,
  STRAVA_DEV_KEY,
  STRAVA_ENV_VAR_NAME,
} from '../env';

const SHARED_SECRET = 'shared-test-only-secret';
const MOONBOARD_SECRET = 'moonboard-test-only-secret';
const STRAVA_SECRET = 'strava-test-only-secret';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('Strava credentials', () => {
  it('round-trips with the Strava secret', () => {
    vi.stubEnv('AURORA_CREDENTIALS_SECRET', SHARED_SECRET);
    vi.stubEnv(STRAVA_ENV_VAR_NAME, STRAVA_SECRET);
    const ciphertext = encryptStravaCredential('strava-refresh-token');
    expect(decryptStravaCredential(ciphertext)).toBe('strava-refresh-token');
    expect(decryptWithSecret(STRAVA_SECRET, ciphertext)).toBe('strava-refresh-token');
  });

  it('cannot be read with the Aurora key, and the Aurora key cannot read Strava values', () => {
    vi.stubEnv('AURORA_CREDENTIALS_SECRET', SHARED_SECRET);
    vi.stubEnv(STRAVA_ENV_VAR_NAME, STRAVA_SECRET);
    expect(() => decrypt(encryptStravaCredential('strava-access-token'))).toThrow();
    expect(() => decryptStravaCredential(encrypt('aurora-password'))).toThrow();
  });

  it('cannot be read with the MoonBoard key, and the other way round', () => {
    vi.stubEnv('AURORA_CREDENTIALS_SECRET', SHARED_SECRET);
    vi.stubEnv(MOONBOARD_ENV_VAR_NAME, MOONBOARD_SECRET);
    vi.stubEnv(STRAVA_ENV_VAR_NAME, STRAVA_SECRET);
    expect(() => decryptMoonBoardCredential(encryptStravaCredential('strava-access-token'))).toThrow();
    expect(() => decryptStravaCredential(encryptMoonBoardCredential('moon-password'))).toThrow();
  });

  it('works when the Aurora and MoonBoard keys are not set at all', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('AURORA_CREDENTIALS_SECRET', '');
    vi.stubEnv(MOONBOARD_ENV_VAR_NAME, '');
    vi.stubEnv(STRAVA_ENV_VAR_NAME, STRAVA_SECRET);
    expect(decryptStravaCredential(encryptStravaCredential('strava-access-token'))).toBe('strava-access-token');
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
    vi.stubEnv(STRAVA_ENV_VAR_NAME, value ?? '');
    if (value === undefined) {
      delete process.env[STRAVA_ENV_VAR_NAME];
    }
    expect(() => getStravaCredentialsSecret()).toThrow('STRAVA_CREDENTIALS_SECRET environment variable is not set');
    expect(() => encryptStravaCredential('token')).toThrow('STRAVA_CREDENTIALS_SECRET');
    expect(() => decryptStravaCredential(encrypt('token'))).toThrow('STRAVA_CREDENTIALS_SECRET');
  });

  it('rejects a Strava secret equal to the Aurora key', () => {
    vi.stubEnv('AURORA_CREDENTIALS_SECRET', SHARED_SECRET);
    vi.stubEnv(STRAVA_ENV_VAR_NAME, SHARED_SECRET);
    expect(() => encryptStravaCredential('token')).toThrow(
      'STRAVA_CREDENTIALS_SECRET must differ from AURORA_CREDENTIALS_SECRET',
    );
  });

  it("rejects the Aurora key's development default", () => {
    vi.stubEnv('AURORA_CREDENTIALS_SECRET', '');
    vi.stubEnv(STRAVA_ENV_VAR_NAME, 'changeme-development-key');
    expect(() => encryptStravaCredential('token')).toThrow('must differ from AURORA_CREDENTIALS_SECRET');
  });

  it('rejects a Strava secret equal to the MoonBoard key', () => {
    vi.stubEnv('AURORA_CREDENTIALS_SECRET', SHARED_SECRET);
    vi.stubEnv(MOONBOARD_ENV_VAR_NAME, MOONBOARD_SECRET);
    vi.stubEnv(STRAVA_ENV_VAR_NAME, MOONBOARD_SECRET);
    expect(() => encryptStravaCredential('token')).toThrow(
      'STRAVA_CREDENTIALS_SECRET must differ from MOONBOARD_CREDENTIALS_SECRET',
    );
  });

  it("rejects the MoonBoard key's development value, even in development", () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('AURORA_CREDENTIALS_SECRET', SHARED_SECRET);
    vi.stubEnv(MOONBOARD_ENV_VAR_NAME, '');
    vi.stubEnv(STRAVA_ENV_VAR_NAME, MOONBOARD_DEV_KEY);
    expect(() => encryptStravaCredential('token')).toThrow('must differ from MOONBOARD_CREDENTIALS_SECRET');
  });

  it.each([
    ['a trailing space', `${STRAVA_SECRET} `],
    ['a trailing newline', `${STRAVA_SECRET}\n`],
    ['a leading tab', `\t${STRAVA_SECRET}`],
    ['the shared key plus a trailing newline', `${SHARED_SECRET}\n`],
  ])('rejects a secret with %s', (_label, value) => {
    vi.stubEnv('AURORA_CREDENTIALS_SECRET', SHARED_SECRET);
    vi.stubEnv(STRAVA_ENV_VAR_NAME, value);
    expect(() => encryptStravaCredential('token')).toThrow(
      'STRAVA_CREDENTIALS_SECRET must not start or end with whitespace',
    );
  });

  it('accepts the public development value only when NODE_ENV is development', () => {
    vi.stubEnv('AURORA_CREDENTIALS_SECRET', SHARED_SECRET);
    vi.stubEnv(STRAVA_ENV_VAR_NAME, STRAVA_DEV_KEY);
    vi.stubEnv('NODE_ENV', 'development');
    expect(decryptStravaCredential(encryptStravaCredential('token'))).toBe('token');
  });

  it.each([
    ['unset', undefined],
    ['production', 'production'],
    ['test', 'test'],
  ])('rejects the public development value when NODE_ENV is %s', (_label, nodeEnv) => {
    vi.stubEnv('AURORA_CREDENTIALS_SECRET', SHARED_SECRET);
    vi.stubEnv(STRAVA_ENV_VAR_NAME, STRAVA_DEV_KEY);
    vi.stubEnv('NODE_ENV', nodeEnv ?? '');
    if (nodeEnv === undefined) {
      delete process.env.NODE_ENV;
    }
    expect(() => encryptStravaCredential('token')).toThrow('public development value');
  });

  it('matches the development value the backend ships', () => {
    const backendEnv = readFileSync(new URL('../../../backend/.env.development', import.meta.url), 'utf8');
    expect(backendEnv).toMatch(new RegExp(`^${STRAVA_ENV_VAR_NAME}=${STRAVA_DEV_KEY}$`, 'm'));
  });
});
