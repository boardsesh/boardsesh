import { createMMKV } from 'react-native-mmkv';

// The signed-in climber's name and photo URL, kept so a cold open draws the header avatar on its first
// frame instead of after the profile request. See `useHeaderProfile`.
// Per account: every account boundary forgets it (`clearAccountScopedCaches`). Never holds the email.

export type HeaderProfile = { displayName: string | null; avatarUrl: string | null };

type HeaderProfileStorage = Pick<ReturnType<typeof createMMKV>, 'getString' | 'set' | 'remove'>;

const STORAGE_ID = 'boardsesh-header-profile-v1';
const PROFILE_KEY = 'profile';

let storage: HeaderProfileStorage | null | undefined;

function getStorage(): HeaderProfileStorage | null {
  if (storage === undefined) {
    try {
      storage = createMMKV({ id: STORAGE_ID });
    } catch {
      // No native storage (a broken install): the avatar waits for the profile request.
      storage = null;
    }
  }
  return storage;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** The name and photo kept from the last launch, or null when none were. */
export function readHeaderProfile(): HeaderProfile | null {
  try {
    const stored = getStorage()?.getString(PROFILE_KEY);
    if (!stored) {
      return null;
    }
    const parsed: unknown = JSON.parse(stored);
    if (typeof parsed !== 'object' || parsed === null) {
      return null;
    }
    const { displayName, avatarUrl } = parsed as { displayName?: unknown; avatarUrl?: unknown };
    return { displayName: stringOrNull(displayName), avatarUrl: stringOrNull(avatarUrl) };
  } catch {
    return null;
  }
}

export function rememberHeaderProfile({ displayName, avatarUrl }: HeaderProfile): void {
  try {
    getStorage()?.set(PROFILE_KEY, JSON.stringify({ displayName, avatarUrl }));
  } catch {
    // Not kept: the next cold open waits for the profile request.
  }
}

/** Forget the kept profile. Called at every account boundary. */
export function clearHeaderProfile(): void {
  try {
    getStorage()?.remove(PROFILE_KEY);
  } catch {
    // Nothing to forget.
  }
}

/** Test seam: bind the next read to this storage (or to none). */
export function resetHeaderProfileForTests(testStorage?: HeaderProfileStorage | null): void {
  storage = testStorage;
}
