import { extractInstagramHandle } from '@boardsesh/shared-schema';

/** Pages of Instagram's own, which a link to a post or a reel starts with. */
const NOT_A_CLIMBER = new Set(['p', 'reel', 'reels', 'tv', 'stories', 'explore', 'accounts']);
/** The longest that Instagram allows. */
const LONGEST = 30;

/** The handle under the mark, without its @. Null when their profile has no link to an Instagram profile. */
export function markHandle(profileUrl: string | null | undefined): string | null {
  const handle = extractInstagramHandle(profileUrl ?? null);
  return handle && handle.length <= LONGEST && !NOT_A_CLIMBER.has(handle.toLowerCase()) ? handle : null;
}
