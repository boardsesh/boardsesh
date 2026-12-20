// Non-secret typed key-value store backed by AsyncStorage — the React Native
// community standard for non-encrypted persistent preferences. Use this for
// UI preferences, last-selected values, feature gates, etc.
//
// **Use `expo-secure-store` instead** for auth tokens, refresh tokens, and
// anything else that should be encrypted at rest. SecureStore is hardware-
// backed on iOS (Keychain) and Android (Keystore) and has a 2 KB per-value
// limit. AsyncStorage has no encryption and a larger per-value limit.
//
// Web's analogue is `packages/web/app/lib/user-preferences-db.ts`
// (IndexedDB-backed). This wrapper exposes a comparable JSON-typed API so
// the two platforms can drift less.

import AsyncStorage from '@react-native-async-storage/async-storage';

/** Read a JSON-serialized preference. Returns null when the key is missing or the
 *  stored payload fails to parse. With strictParsing, a present key must contain
 *  valid, non-null JSON; corrupt or decoded-null records reject instead.
 *
 *  A storage-read REJECTION is intentionally NOT swallowed here — it propagates so
 *  a one-time-load store can distinguish "read failed" (e.g. iOS denying the
 *  backing-file read on a background launch before first unlock) from "no value
 *  stored", and RETRY after unlock rather than caching the default. The obligation
 *  that carries: every consumer's load singleton must clear a rejected promise and
 *  its call sites must `.catch`, so the rejection never floats into error tracking.
 *  See session-recording-preference.ts / dimension-lock-store.ts /
 *  grade-format-preference.ts for the pattern (#3610). */
export async function getPreference<T>(
  key: string,
  { strictParsing = false }: { strictParsing?: boolean } = {},
): Promise<T | null> {
  const raw = await AsyncStorage.getItem(key);
  if (raw === null) {
    return null;
  }
  try {
    const parsedPreference = JSON.parse(raw) as T | null;
    if (strictParsing && parsedPreference === null) {
      throw new SyntaxError('Stored preference record was null');
    }
    return parsedPreference;
  } catch (parseError) {
    // Ownership records must distinguish corruption from a missing key.
    // Their callers own rejection handling and must fail closed.
    if (strictParsing) {
      throw parseError;
    }
    return null;
  }
}

/** Write a JSON-serializable preference. Overwrites any existing value. */
export async function setPreference<T>(key: string, value: T): Promise<void> {
  await AsyncStorage.setItem(key, JSON.stringify(value));
}

/** Remove a preference. No-op when the key is absent. */
export async function removePreference(key: string): Promise<void> {
  await AsyncStorage.removeItem(key);
}

/** Every stored preference key the predicate accepts. */
export async function listPreferenceKeys(matchesKey: (key: string) => boolean): Promise<string[]> {
  return (await AsyncStorage.getAllKeys()).filter(matchesKey);
}

/** Remove every preference whose key matches the supplied predicate. */
export async function removePreferencesMatching(matchesKey: (key: string) => boolean): Promise<void> {
  const matchingKeys = (await AsyncStorage.getAllKeys()).filter(matchesKey);
  if (matchingKeys.length === 0) {
    return;
  }
  await AsyncStorage.removeMany(matchingKeys);
}
