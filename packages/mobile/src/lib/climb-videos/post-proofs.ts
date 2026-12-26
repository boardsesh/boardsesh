import { keptMap, type KeptStorage } from './kept-map';

// When "the server has no such video" means that it was deleted, and when it only means that it isn't there yet. A
// personal folder is shared between phones: the second one knows the id of a post that the first one may still have
// to send. So it counts for a video that this phone watched on Boardsesh or sent itself, and for one that the server
// still doesn't know after a month. Kept on the phone, because the video can be deleted while the app is closed, or
// by the sign-out that takes back what was still on its way.

/** No post is still on its way after this. */
const LONGEST_WAIT_MS = 30 * 24 * 60 * 60_000;

export function createPostProofs(storage?: () => KeptStorage) {
  /** That it was there, or when the server first said that it isn't. */
  const proofs = keptMap<'there' | number>({
    key: 'proofs',
    parse: (stored) => (stored === 'there' || typeof stored === 'number' ? stored : undefined),
    // Without its proof a post counts as "nobody knows".
    atMost: 1_000,
    storage,
  });
  return {
    /** Videos that were ready to watch, or that are in this phone's own queue. */
    wereThere(ids: readonly string[]) {
      const isNews = ids.filter((id) => proofs.all().get(id) !== 'there');
      if (isNews.length > 0) {
        proofs.change(new Map(isNews.map((id) => [id, 'there'])));
      }
    },
    /** The server says that there is no such video now. Whether that means it is gone. */
    isGone(id: string, now: number): boolean {
      const proof = proofs.all().get(id);
      if (proof === undefined) {
        proofs.change(new Map([[id, now]]));
        return false;
      }
      return proof === 'there' || now - proof >= LONGEST_WAIT_MS;
    },
  };
}
