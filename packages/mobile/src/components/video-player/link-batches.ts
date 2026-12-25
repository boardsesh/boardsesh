import { isGraphqlValidationFailedError } from '../../lib/graphql/extract-error-message';
import type { ClimbVideoPlayback } from '../../lib/video-post/climb-video-requests';
import type { AskForLinks } from './use-video-links';

/** What the server gives in one answer. */
const MOST = 10;
/**
 * Links last an hour at least and a page asks for new ones after 55 minutes, so none may be older than this when
 * a page gets them.
 */
const FRESH_MS = 4 * 60_000;

type Links = { links: ClimbVideoPlayback; at: number };

export type LinkRequests = {
  one: AskForLinks;
  /** What may not be watched is missing from the answer. */
  many: (ids: readonly string[]) => Promise<readonly { id: string; playback: ClimbVideoPlayback }[]>;
  /** The videos after this one that a page could ask for, nearest first. */
  after: (id: string) => readonly string[];
};

/**
 * Asks for the links of a few videos at once: a page that wants its own gets those of the pages after it along
 * with them. For one open player, and gone with it. The links are keys, so they stay in here and each is handed
 * out once: whoever asks again has a reason to want new ones.
 */
export function batchLinks({ one, many, after }: LinkRequests): AskForLinks {
  const held = new Map<string, Links>();
  const asking = new Map<string, Promise<void>>();
  /** Missing from an answer. Asking for just that one says why. */
  const alone = new Set<string>();
  let canBatch = true;

  const isHeld = (id: string) => Date.now() - (held.get(id)?.at ?? 0) < FRESH_MS;
  const take = (id: string) => {
    const links = isHeld(id) ? held.get(id)?.links : undefined;
    held.delete(id);
    return links;
  };
  const askMany = async (ids: readonly string[]) => {
    try {
      const answer = await many(ids);
      const at = Date.now();
      answer.forEach(({ id, playback }) => held.set(id, { links: playback, at }));
      ids.filter((id) => !held.has(id)).forEach((id) => alone.add(id));
    } catch (error) {
      if (!isGraphqlValidationFailedError(error)) {
        throw error;
      }
      // A server that doesn't know the question yet.
      canBatch = false;
    } finally {
      ids.forEach((id) => asking.delete(id));
    }
  };

  return async (id) => {
    const known = take(id);
    if (known) {
      return known;
    }
    let request = asking.get(id);
    if (!request && canBatch && !alone.has(id)) {
      const others = after(id).filter((other) => !isHeld(other) && !asking.has(other) && !alone.has(other));
      const ids = [id, ...others.slice(0, MOST - 1)];
      if (ids.length > 1) {
        request = askMany(ids);
        for (const each of ids) {
          asking.set(each, request);
        }
      }
    }
    await request;
    return take(id) ?? one(id);
  };
}
