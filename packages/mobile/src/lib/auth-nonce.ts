import { getRandomBytes } from 'expo-crypto';

// CSPRNG nonce, as lowercase hex. We hand Apple SHA-256(nonce) and send the raw
// value to the backend, which re-hashes to bind the token to this attempt — so
// the raw nonce never lives in the identity token (Apple echoes the request
// nonce verbatim).
export function generateNonce(): string {
  const bytes = getRandomBytes(16);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
