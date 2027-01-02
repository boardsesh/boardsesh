import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  decrypt,
  decryptGymWifiPassword,
  decryptMoonBoardCredential,
  decryptStravaCredential,
  decryptWithSecret,
  encrypt,
  encryptGymWifiPassword,
  encryptMoonBoardCredential,
  encryptStravaCredential,
  encryptWithSecret,
} from '../crypto';
import {
  getGymWifiSecret,
  GYM_WIFI_DEV_KEY,
  GYM_WIFI_ENV_VAR_NAME,
  MOONBOARD_DEV_KEY,
  MOONBOARD_ENV_VAR_NAME,
  STRAVA_DEV_KEY,
  STRAVA_ENV_VAR_NAME,
} from '../env';

const SHARED_ENV_VAR_NAME = 'AURORA_CREDENTIALS_SECRET';
const SHARED_SECRET = 'shared-test-only-secret';
const MOONBOARD_SECRET = 'moonboard-test-only-secret';
const STRAVA_SECRET = 'strava-test-only-secret';
const GYM_WIFI_SECRET = 'gym-wifi-test-only-secret';
const PASSWORD = 'ten a muerte 2027';
const GYM = '6f0c2a53-3f0e-4b53-9d0e-0d5f6b9a1c11';
const OTHER_GYM = '6f0c2a53-3f0e-4b53-9d0e-0d5f6b9a1c12';

beforeEach(() => {
  vi.stubEnv(SHARED_ENV_VAR_NAME, SHARED_SECRET);
  vi.stubEnv(MOONBOARD_ENV_VAR_NAME, MOONBOARD_SECRET);
  vi.stubEnv(STRAVA_ENV_VAR_NAME, STRAVA_SECRET);
  vi.stubEnv(GYM_WIFI_ENV_VAR_NAME, GYM_WIFI_SECRET);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('guest Wi-Fi passwords of gyms', () => {
  it('round-trips with its own secret, and no two ciphertexts are alike', () => {
    const ciphertext = encryptGymWifiPassword(PASSWORD, GYM);
    expect(ciphertext).not.toContain(PASSWORD);
    expect(encryptGymWifiPassword(PASSWORD, GYM)).not.toBe(ciphertext);
    expect(decryptGymWifiPassword(ciphertext, GYM)).toBe(PASSWORD);
  });

  it('can be read for the gym it was saved at and no other', () => {
    const ciphertext = encryptGymWifiPassword(PASSWORD, GYM);
    for (const gymUuid of [OTHER_GYM, '', GYM.toUpperCase()]) {
      expect(() => decryptGymWifiPassword(ciphertext, gymUuid)).toThrow();
    }
    // Not with the same key and no gym either, in both directions.
    expect(() => decryptWithSecret(GYM_WIFI_SECRET, ciphertext)).toThrow();
    expect(() => decryptGymWifiPassword(encryptWithSecret(GYM_WIFI_SECRET, PASSWORD), GYM)).toThrow();
  });

  it.each([
    ['Aurora', encrypt, decrypt],
    ['MoonBoard', encryptMoonBoardCredential, decryptMoonBoardCredential],
    ['Strava', encryptStravaCredential, decryptStravaCredential],
  ])('cannot be read with the %s key, and the other way round', (_label, encryptOther, decryptOther) => {
    expect(() => decryptOther(encryptGymWifiPassword(PASSWORD, GYM))).toThrow();
    expect(() => decryptGymWifiPassword(encryptOther(PASSWORD), GYM)).toThrow();
  });

  it('works when no other key is set', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv(SHARED_ENV_VAR_NAME, '');
    vi.stubEnv(MOONBOARD_ENV_VAR_NAME, '');
    vi.stubEnv(STRAVA_ENV_VAR_NAME, '');
    expect(decryptGymWifiPassword(encryptGymWifiPassword(PASSWORD, GYM), GYM)).toBe(PASSWORD);
  });

  it.each([
    ['unset', undefined],
    ['empty', ''],
    ['whitespace', '   '],
  ])('fails closed when the secret is %s, even in development with the other keys set', (_label, value) => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv(GYM_WIFI_ENV_VAR_NAME, value ?? '');
    if (value === undefined) {
      delete process.env[GYM_WIFI_ENV_VAR_NAME];
    }
    expect(() => getGymWifiSecret()).toThrow('GYM_WIFI_SECRET environment variable is not set');
    expect(() => encryptGymWifiPassword(PASSWORD, GYM)).toThrow('GYM_WIFI_SECRET');
    expect(() => decryptGymWifiPassword(encrypt(PASSWORD), GYM)).toThrow('GYM_WIFI_SECRET');
  });

  it.each([
    ['the Aurora key', SHARED_SECRET, SHARED_ENV_VAR_NAME],
    ["the Aurora key's development default", 'changeme-development-key', SHARED_ENV_VAR_NAME],
    ['the MoonBoard key', MOONBOARD_SECRET, MOONBOARD_ENV_VAR_NAME],
    ["the MoonBoard key's development value", MOONBOARD_DEV_KEY, MOONBOARD_ENV_VAR_NAME],
    ['the Strava key', STRAVA_SECRET, STRAVA_ENV_VAR_NAME],
    ["the Strava key's development value", STRAVA_DEV_KEY, STRAVA_ENV_VAR_NAME],
  ])('rejects %s, even in development', (_label, value, otherName) => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv(GYM_WIFI_ENV_VAR_NAME, value);
    expect(() => encryptGymWifiPassword(PASSWORD, GYM)).toThrow(`GYM_WIFI_SECRET must differ from ${otherName}`);
  });

  it.each([
    ['a trailing space', `${GYM_WIFI_SECRET} `],
    ['a trailing newline', `${GYM_WIFI_SECRET}\n`],
    ['a leading tab', `\t${GYM_WIFI_SECRET}`],
    ['another key plus a trailing newline', `${SHARED_SECRET}\n`],
  ])('rejects a secret with %s', (_label, value) => {
    vi.stubEnv(GYM_WIFI_ENV_VAR_NAME, value);
    expect(() => encryptGymWifiPassword(PASSWORD, GYM)).toThrow(
      'GYM_WIFI_SECRET must not start or end with whitespace',
    );
  });

  it('accepts the public development value only when NODE_ENV is development', () => {
    vi.stubEnv(GYM_WIFI_ENV_VAR_NAME, GYM_WIFI_DEV_KEY);
    vi.stubEnv('NODE_ENV', 'development');
    expect(decryptGymWifiPassword(encryptGymWifiPassword(PASSWORD, GYM), GYM)).toBe(PASSWORD);
  });

  it.each([
    ['unset', undefined],
    ['production', 'production'],
    ['test', 'test'],
  ])('rejects the public development value when NODE_ENV is %s', (_label, nodeEnv) => {
    vi.stubEnv(GYM_WIFI_ENV_VAR_NAME, GYM_WIFI_DEV_KEY);
    vi.stubEnv('NODE_ENV', nodeEnv ?? '');
    if (nodeEnv === undefined) {
      delete process.env.NODE_ENV;
    }
    expect(() => encryptGymWifiPassword(PASSWORD, GYM)).toThrow('public development value');
  });

  it.each([
    ['the Aurora key', SHARED_SECRET],
    ['a padded one', `${GYM_WIFI_SECRET} `],
    ['the public development value', GYM_WIFI_DEV_KEY],
  ])('never repeats the secret when it refuses %s', (_label, value) => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv(GYM_WIFI_ENV_VAR_NAME, value);
    let message = '';
    try {
      getGymWifiSecret();
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain(GYM_WIFI_ENV_VAR_NAME);
    expect(message).not.toContain(value.trim());
  });

  it('matches the development value the backend ships', () => {
    const backendEnv = readFileSync(new URL('../../../backend/.env.development', import.meta.url), 'utf8');
    expect(backendEnv).toMatch(new RegExp(`^${GYM_WIFI_ENV_VAR_NAME}=${GYM_WIFI_DEV_KEY}$`, 'm'));
  });
});
