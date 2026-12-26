import { replaceEqualDeep } from '@tanstack/react-query';
import type { ClimbVideo } from '../video-post/climb-video-requests';
import { createPostNames } from './post-names';
import { createPostProofs } from './post-proofs';

// What became of the videos this climber posted, by the id of the video. A saved attempt remembers what it was
// posted as and nothing else: the post can be deleted on another phone, or be on another log. That it is missing
// from a list proves neither, because lists end somewhere. So nothing here is a guess: the server named the video,
// or it said that there is none and this phone knows that there was one (`post-proofs.ts`).

export type PostFate =
  | { id: string; kind: 'gone' }
  /** `row.logUuid` is the log it is on, null for none. */
  | { id: string; kind: 'there'; row: ClimbVideo };

/** The video, null for one that is gone, and undefined when nobody can say. */
export type AskOwnPost = (id: string) => Promise<ClimbVideo | null | undefined>;

const REMEMBER_FOR_MS = 15 * 60_000;
const TRY_AGAIN_MS = 60_000;

export function createPostFates(
  now: () => number = () => Date.now(),
  proofs = createPostProofs(),
  names = createPostNames(),
) {
  const known = new Map<string, PostFate>();
  /** When it is worth asking again. */
  const askAgainAt = new Map<string, number>();
  const listeners = new Set<() => void>();
  const answerListeners = new Set<() => void>();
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
  /** Whether this is news. No video of a post that this phone never saw there tells nothing about it. */
  const learn = (id: string, answer: ClimbVideo | null) => {
    if (answer && answer.state !== 'REMOVED') {
      return become({ id, kind: 'there', row: answer });
    }
    return answer || proofs.isGone(id, now()) ? become({ id, kind: 'gone' }) : known.delete(id);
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
        continue;
      }
      if (answer?.state === 'READY') {
        proofs.wereThere([id]);
      }
      if (learn(id, answer)) {
        tell();
      }
    }
    isAsking = false;
  };

  return {
    /**
     * The same object until something in it changes. Undefined while nobody knows, and for one that went up again
     * under another id: that the old one is gone says nothing about the video.
     */
    get: (id: string): PostFate | undefined => (names.has(id) ? undefined : known.get(id)),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Whenever a list came in: what nobody could say before is worth another try then. */
    onAnswer: (listener: () => void) => {
      answerListeners.add(listener);
      return () => {
        answerListeners.delete(listener);
      };
    },
    /** Every list and answer with videos in it. A row without a word about its log only says that it is there. */
    hear(rows: readonly ClimbVideo[]) {
      const mine = rows.filter(({ isMine }) => isMine);
      proofs.wereThere(mine.flatMap(({ id, state }) => (state === 'READY' ? [id] : [])));
      const changes = mine.map((row) => {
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
      answerListeners.forEach((listener) => listener());
    },
    /** Posts of this phone's own queue. What it no longer sends and the server doesn't have is gone. */
    sentHere: (ids: readonly string[]) => proofs.wereThere(ids),
    /** Posts of this account that got a new id, by the old one. */
    sentAgain(owner: string, found: ReadonlyMap<string, string>) {
      if (names.learn(owner, found)) {
        tell();
      }
    },
    /** What saved attempts of this account may still go by, and the id that each should have. */
    newNames: (owner: string) => names.of(owner),
    /**
     * What a post is called now, by each old id that an attempt may still go by. The attempt's video is the one of
     * the new id: that the old one is off the screens, or gone, says nothing about it. A stable object.
     */
    names: () => names.now(),
    /** No attempt goes by these old ids any more. */
    renamed(ids: readonly string[]) {
      if (ids.length > 0) {
        names.drop(new Set(ids));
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
    /** The one thing here that has the id of an account in it. */
    forgetAccount(owner: string) {
      names.forget(owner);
      tell();
    },
    /**
     * For the next account. Which ids were there, and which got another one, stays on the phone: the saved attempts
     * of this account do too, and they need it when it is back.
     */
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
