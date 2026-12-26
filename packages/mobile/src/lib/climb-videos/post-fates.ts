import { replaceEqualDeep } from '@tanstack/react-query';
import type { ClimbVideo } from '../video-post/climb-video-requests';

// What became of the videos this climber posted, by the id of the video. A saved attempt remembers what it was
// posted as and nothing else: the post can be deleted on another phone, or be on another log. That it is missing
// from a list proves neither, because lists end somewhere. So nothing here is a guess: the server named the video,
// or it said that there is none.

export type PostFate =
  | { id: string; kind: 'gone' }
  /** `row.logUuid` is the log it is on, null for none. */
  | { id: string; kind: 'there'; row: ClimbVideo };

/** The video, null for one that is gone, and undefined when nobody can say. */
export type AskOwnPost = (id: string) => Promise<ClimbVideo | null | undefined>;

const REMEMBER_FOR_MS = 15 * 60_000;
const TRY_AGAIN_MS = 60_000;

export function createPostFates(now: () => number = Date.now) {
  const known = new Map<string, PostFate>();
  /** When it is worth asking again. */
  const askAgainAt = new Map<string, number>();
  const listeners = new Set<() => void>();
  let waiting: string[] = [];
  let isAsking = false;
  /** An answer for the account before is dropped. */
  let account = 0;
  const become = (fate: PostFate) => {
    const before = known.get(fate.id);
    const next = replaceEqualDeep(before, fate);
    if (next !== before) {
      known.set(fate.id, next);
      return true;
    }
    return false;
  };
  const tell = () => listeners.forEach((listener) => listener());

  const work = async (ask: AskOwnPost) => {
    isAsking = true;
    for (let id = waiting.shift(); id !== undefined; id = waiting.shift()) {
      const askedFor = account;
      const answer = await ask(id).catch(() => undefined);
      if (askedFor !== account) {
        continue;
      }
      if (answer === undefined) {
        askAgainAt.set(id, now() + TRY_AGAIN_MS);
      } else if (become(answer === null ? { id, kind: 'gone' } : { id, kind: 'there', row: answer })) {
        tell();
      }
    }
    isAsking = false;
  };

  return {
    /** The same object until something in it changes. Undefined while nobody knows. */
    get: (id: string): PostFate | undefined => known.get(id),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Every list and answer with videos in it. A row without a word about its log only says that it is there. */
    hear(rows: readonly ClimbVideo[]) {
      const changes = rows
        .filter(({ isMine }) => isMine)
        .map((row) => {
          if (row.state === 'REMOVED') {
            return become({ id: row.id, kind: 'gone' });
          }
          if (row.logUuid !== undefined) {
            askAgainAt.set(row.id, now() + REMEMBER_FOR_MS);
            return become({ id: row.id, kind: 'there', row });
          }
          return known.get(row.id)?.kind === 'gone' && known.delete(row.id);
        });
      if (changes.includes(true)) {
        tell();
      }
    },
    /** Asks about those that nobody asked about lately, one at a time. */
    look(ids: readonly string[], ask: AskOwnPost) {
      const due = [...new Set(ids)].filter((id) => (askAgainAt.get(id) ?? 0) <= now());
      due.forEach((id) => askAgainAt.set(id, now() + REMEMBER_FOR_MS));
      waiting.push(...due);
      if (!isAsking && waiting.length > 0) {
        void work(ask);
      }
    },
    /** For the next account. */
    clear() {
      account += 1;
      waiting = [];
      known.clear();
      askAgainAt.clear();
      tell();
    },
  };
}

export const postFates = createPostFates();
