import crypto from 'crypto';
import { deriveKey } from './key-derivation';
import {
  getEncryptionSecret,
  getGymWifiSecret,
  getMoonBoardCredentialsSecret,
  getStravaCredentialsSecret,
} from './env';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 16;
const TAG_LENGTH = 16;

/** With `context` the value opens only with the same one. It is checked, not stored. */
function encryptWithKey(key: Buffer, text: string, context?: string): string {
  const iv = crypto.randomBytes(IV_LENGTH);

  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  if (context !== undefined) {
    cipher.setAAD(Buffer.from(context, 'utf8'));
  }

  let encrypted = cipher.update(text, 'utf8', 'hex');
  encrypted += cipher.final('hex');

  const authTag = cipher.getAuthTag();

  // Combine IV + authTag + encrypted data
  const combined = Buffer.concat([iv, authTag, Buffer.from(encrypted, 'hex')]);

  return combined.toString('base64');
}

function decryptWithKey(key: Buffer, encryptedText: string, context?: string): string {
  const combined = Buffer.from(encryptedText, 'base64');

  // Extract IV, authTag, and encrypted data
  const iv = combined.subarray(0, IV_LENGTH);
  const authTag = combined.subarray(IV_LENGTH, IV_LENGTH + TAG_LENGTH);
  const encrypted = combined.subarray(IV_LENGTH + TAG_LENGTH);

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);
  if (context !== undefined) {
    decipher.setAAD(Buffer.from(context, 'utf8'));
  }

  let decrypted = decipher.update(encrypted.toString('hex'), 'hex', 'utf8');
  decrypted += decipher.final('utf8');

  return decrypted;
}

function requireSecret(secret: string): string {
  if (typeof secret !== 'string' || secret.length === 0) {
    throw new Error('An encryption secret must be a non-empty string');
  }
  return secret;
}

/**
 * Encrypts a string using AES-256-GCM with PBKDF2 key derivation, keyed by the
 * shared credential secret (`AURORA_CREDENTIALS_SECRET`).
 *
 * @param text - The plaintext to encrypt
 * @returns Base64-encoded encrypted string containing IV + AuthTag + EncryptedData
 */
export function encrypt(text: string): string {
  return encryptWithKey(deriveKey(getEncryptionSecret()), text);
}

/**
 * Decrypts an AES-256-GCM encrypted string made by {@link encrypt}.
 *
 * @param encryptedText - Base64-encoded encrypted string with IV and auth tag
 * @returns The decrypted plaintext
 * @throws Error if decryption fails (wrong key, tampered data, etc.)
 */
export function decrypt(encryptedText: string): string {
  return decryptWithKey(deriveKey(getEncryptionSecret()), encryptedText);
}

/**
 * Same format as {@link encrypt} (AES-256-GCM, PBKDF2 key, IV + tag + data in
 * base64), keyed by the secret the caller passes instead of the shared one.
 *
 * @throws Error if the secret is empty
 */
export function encryptWithSecret(secret: string, text: string): string {
  return encryptWithKey(deriveKey(requireSecret(secret)), text);
}

/**
 * Decrypts a value made by {@link encryptWithSecret} with the same secret.
 *
 * @throws Error if the secret is empty or decryption fails
 */
export function decryptWithSecret(secret: string, encryptedText: string): string {
  return decryptWithKey(deriveKey(requireSecret(secret)), encryptedText);
}

/**
 * Encrypts a MoonBoard account credential with `MOONBOARD_CREDENTIALS_SECRET`.
 * Never uses the shared key: a missing MoonBoard secret throws.
 */
export function encryptMoonBoardCredential(text: string): string {
  return encryptWithSecret(getMoonBoardCredentialsSecret(), text);
}

/**
 * Decrypts a MoonBoard account credential with `MOONBOARD_CREDENTIALS_SECRET`.
 * Never uses the shared key: a missing MoonBoard secret throws.
 */
export function decryptMoonBoardCredential(encryptedText: string): string {
  return decryptWithSecret(getMoonBoardCredentialsSecret(), encryptedText);
}

/**
 * Encrypts a Strava OAuth token with `STRAVA_CREDENTIALS_SECRET`.
 * Never uses the shared key: a missing Strava secret throws.
 */
export function encryptStravaCredential(text: string): string {
  return encryptWithSecret(getStravaCredentialsSecret(), text);
}

/**
 * Decrypts a Strava OAuth token with `STRAVA_CREDENTIALS_SECRET`.
 * Never uses the shared key: a missing Strava secret throws.
 */
export function decryptStravaCredential(encryptedText: string): string {
  return decryptWithSecret(getStravaCredentialsSecret(), encryptedText);
}

const gymWifiContext = (gymUuid: string) => `gym-guest-wifi:${gymUuid}`;

/**
 * Encrypts a gym's guest Wi-Fi password with `GYM_WIFI_SECRET`, for that gym only: copied to
 * another gym's row it can't be read. Never uses the shared key: a missing Wi-Fi secret throws.
 */
export function encryptGymWifiPassword(text: string, gymUuid: string): string {
  return encryptWithKey(deriveKey(getGymWifiSecret()), text, gymWifiContext(gymUuid));
}

/**
 * Decrypts a password that {@link encryptGymWifiPassword} made for the same gym.
 * Never uses the shared key: a missing Wi-Fi secret throws.
 */
export function decryptGymWifiPassword(encryptedText: string, gymUuid: string): string {
  return decryptWithKey(deriveKey(getGymWifiSecret()), encryptedText, gymWifiContext(gymUuid));
}

/**
 * Check if a value appears to be encrypted
 * Useful for detecting if data needs migration or is already encrypted
 */
export function isEncrypted(value: string): boolean {
  try {
    const decoded = Buffer.from(value, 'base64');
    // Minimum length: IV + AuthTag + at least 1 byte of data
    return decoded.length >= IV_LENGTH + TAG_LENGTH + 1;
  } catch {
    return false;
  }
}
