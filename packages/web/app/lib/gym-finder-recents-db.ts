import { getPreference, removePreference, setPreference } from './user-preferences-db';

/**
 * The gym finder's Recent rows: the last gyms and towns picked from its search
 * field, newest first. Kept in this browser only (IndexedDB, through the
 * preference store), never sent anywhere.
 *
 * A recent can be someone's own home wall, so the list belongs to one login:
 * it is stored with the session viewer that wrote it (`sessionViewerKey`), a
 * read under any other viewer drops it, and the account-change cleanup in
 * `query-client-provider.tsx` removes it on sign-out.
 */
export type GymFinderRecent =
  | { kind: 'gym'; slug: string; name: string }
  | { kind: 'place'; label: string; lat: number; lng: number };

export type StoredGymFinderRecents = { owner: string; recents: GymFinderRecent[] };

export const GYM_FINDER_RECENTS_KEY = 'gymFinderRecents';
/** Verdict §2.3: five, kept on the device. */
export const MAX_GYM_FINDER_RECENTS = 5;

/** One entry per gym, and one per town label. */
export function gymFinderRecentKey(recent: GymFinderRecent): string {
  return recent.kind === 'gym' ? `gym:${recent.slug}` : `place:${recent.label.toLowerCase()}`;
}

function isGymFinderRecent(value: unknown): value is GymFinderRecent {
  if (value === null || typeof value !== 'object') {
    return false;
  }
  const entry = value as Record<string, unknown>;
  if (entry.kind === 'gym') {
    return typeof entry.slug === 'string' && typeof entry.name === 'string';
  }
  return (
    entry.kind === 'place' &&
    typeof entry.label === 'string' &&
    Number.isFinite(entry.lat) &&
    Number.isFinite(entry.lng)
  );
}

/** The stored list when `owner` wrote it; anyone else's is removed and reads as empty. */
export async function readGymFinderRecents(owner: string): Promise<GymFinderRecent[]> {
  const stored: unknown = await getPreference(GYM_FINDER_RECENTS_KEY);
  if (stored === null || typeof stored !== 'object') {
    return [];
  }
  const { owner: storedOwner, recents } = stored as Partial<StoredGymFinderRecents>;
  if (storedOwner !== owner) {
    await removePreference(GYM_FINDER_RECENTS_KEY);
    return [];
  }
  return Array.isArray(recents) ? recents.filter(isGymFinderRecent).slice(0, MAX_GYM_FINDER_RECENTS) : [];
}

/** Puts a pick first, dropping its older copy and anything past five. Returns the new list. */
export function withRecent(recents: readonly GymFinderRecent[], recent: GymFinderRecent): GymFinderRecent[] {
  const key = gymFinderRecentKey(recent);
  return [recent, ...recents.filter((entry) => gymFinderRecentKey(entry) !== key)].slice(0, MAX_GYM_FINDER_RECENTS);
}

export async function writeGymFinderRecents(owner: string, recents: readonly GymFinderRecent[]): Promise<void> {
  await setPreference(GYM_FINDER_RECENTS_KEY, { owner, recents: [...recents] });
}
