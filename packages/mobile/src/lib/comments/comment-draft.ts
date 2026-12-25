import type { Comment } from '@boardsesh/shared-schema';

export type CommentDraft = { body: string; replyTo: Comment | null };
export type CommentDraftStore = ReturnType<typeof createCommentDraft>;

const NOTHING: CommentDraft = { body: '', replyTo: null };

/** What is left in the field once `sent` went up: what they typed after it, or all of it when they changed it. */
export const leftOf = (now: string, sent: string): string =>
  now.startsWith(sent) ? now.slice(sent.length).trimStart() : now;

/**
 * What somebody is writing. It is kept outside the place they write it in, so that can close, and a comment that
 * arrives after that still takes its own words out of here.
 */
export function createCommentDraft() {
  let draft = NOTHING;
  const listeners = new Set<() => void>();
  const set = (next: CommentDraft) => {
    draft = next;
    for (const listener of listeners) {
      listener();
    }
  };
  return {
    get: () => draft,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    write: (body: string) => set({ ...draft, body }),
    answer: (replyTo: Comment | null) => set({ ...draft, replyTo }),
    takeOut: (sent: CommentDraft) => {
      const body = leftOf(draft.body, sent.body);
      // What they are still writing goes under the same comment.
      set({ body, replyTo: body || draft.replyTo !== sent.replyTo ? draft.replyTo : null });
    },
  };
}
