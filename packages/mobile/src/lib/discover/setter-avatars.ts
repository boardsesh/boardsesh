/**
 * The setter photos on Discover's "Setters on {board}" row: which names to ask
 * `setterAvatars` about, and how its answer joins back onto the row.
 */

/**
 * The most names one `setterAvatars` request may carry. The server rejects a
 * longer list rather than cutting it (`SETTER_AVATARS_MAX_USERNAMES` in the
 * backend's `validation/schemas/social.ts`); the row shows fewer than this.
 */
export const SETTER_AVATARS_MAX_USERNAMES = 24;

/**
 * The names to ask about: each once, the first {@link SETTER_AVATARS_MAX_USERNAMES}
 * in the row's order, then sorted, so the same row is the same request (and the
 * same cache entry) however its order shifts between refetches.
 */
export function setterAvatarRequestNames(usernames: readonly string[]): string[] {
  return [...new Set(usernames)].slice(0, SETTER_AVATARS_MAX_USERNAMES).sort();
}

/** One `setterAvatars` entry, as much of it as the row reads. */
export type SetterAvatarEntry = { setterUsername: string; avatarUrl?: string | null };

/**
 * Setter name to photo URL. A name the answer leaves out, or one whose photo is
 * null (a screenshot recording blanks other climbers' photos), has no entry, so
 * its circle keeps the monogram.
 */
export function setterAvatarUrls(avatars: readonly SetterAvatarEntry[] | undefined): ReadonlyMap<string, string> {
  const urls = new Map<string, string>();
  for (const { setterUsername, avatarUrl } of avatars ?? []) {
    if (avatarUrl) {
      urls.set(setterUsername, avatarUrl);
    }
  }
  return urls;
}
