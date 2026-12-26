import { createMMKV } from 'react-native-mmkv';

// When "the server has no such video" means that it was deleted, and when it only means that it isn't there yet. A
// personal folder is shared between phones: the second one knows the id of a post that the first one may still have
// to send. So it counts for a video that this phone watched on Boardsesh or sent itself, and for one that the server
// still doesn't know after a month. Kept on the phone, because the video can be deleted while the app is closed.

type ProofStorage = Pick<ReturnType<typeof createMMKV>, 'getString' | 'set' | 'remove'>;
/** By the id of a video: that it was there, or when the server first said that it isn't. */
type Proofs = Map<string, 'there' | number>;

const STORAGE_ID = 'boardsesh-post-proofs-v1';
const KEY = 'proofs';
/** No post is still on its way after this. */
const LONGEST_WAIT_MS = 30 * 24 * 60 * 60_000;
/** The ones that were heard of last. Without its proof a post counts as "nobody knows". */
const KEPT_AT_MOST = 1_000;

let opened: ProofStorage | null = null;
const phone = () => (opened ??= createMMKV({ id: STORAGE_ID }));

function read(storage: () => ProofStorage): Proofs {
  try {
    const kept: unknown = JSON.parse(storage().getString(KEY) ?? '[]');
    const entries = Array.isArray(kept) ? (kept as unknown[]) : [];
    return new Map(
      entries.flatMap((entry): [string, 'there' | number][] => {
        const [id, proof] = Array.isArray(entry) ? (entry as unknown[]) : [];
        return typeof id === 'string' && (proof === 'there' || typeof proof === 'number') ? [[id, proof]] : [];
      }),
    );
  } catch {
    return new Map();
  }
}

export function createPostProofs(storage: () => ProofStorage = phone) {
  let proofs: Proofs | null = null;
  const all = () => (proofs ??= read(storage));
  const keep = (change: Proofs) => {
    proofs = new Map([...all(), ...change].slice(-KEPT_AT_MOST));
    try {
      storage().set(KEY, JSON.stringify([...proofs]));
    } catch {
      // Not kept: after a restart nobody knows, until a list has the video again.
    }
  };
  return {
    /** Videos that were ready to watch, or that are in this phone's own queue. */
    wereThere(ids: readonly string[]) {
      const isNews = ids.filter((id) => all().get(id) !== 'there');
      if (isNews.length > 0) {
        keep(new Map(isNews.map((id) => [id, 'there'])));
      }
    },
    /** The server says that there is no such video now. Whether that means it is gone. */
    isGone(id: string, now: number): boolean {
      const proof = all().get(id);
      if (proof === undefined) {
        keep(new Map([[id, now]]));
        return false;
      }
      return proof === 'there' || now - proof >= LONGEST_WAIT_MS;
    },
    clear() {
      proofs = null;
      try {
        storage().remove(KEY);
      } catch {
        // Nothing to forget.
      }
    },
  };
}
