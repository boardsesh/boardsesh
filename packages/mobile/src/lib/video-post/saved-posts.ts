// What the queue leaves on the phone: a list per account, the videos in it, and the parts cut from
// them. Which of those stay, and what goes when an account does.

import { parseVideoPosts, type UnreadPost } from './parse-video-post';
import type { PostEngineIO } from './post-engine-io';
import type { Posts } from './post-queue';

type Unread = readonly UnreadPost[];

/** One account's list as it is saved. What this version can't read goes back exactly as it came. */
export const toSave = (posts: Posts, unread: Unread) => JSON.stringify([...posts, ...unread.map(({ saved }) => saved)]);

export const filesToKeep = (posts: Posts, unread: Unread): ReadonlySet<string> =>
  new Set([
    ...posts.flatMap(({ stage, file }) => (stage.kind === 'stopping' ? [] : [file])),
    ...unread.flatMap(({ file }) => file ?? []),
  ]);

export const uploadingIds = (posts: Posts): ReadonlySet<string> =>
  new Set(posts.flatMap(({ stage, id }) => (stage.kind === 'uploading' ? [id] : [])));

/**
 * Takes every other account's videos off this phone. All that stays of them is which ones the server
 * still has to delete, for when that account is back: nobody else can ask for it. An upload that only
 * broke off is not among those. The server gives up on it by itself, or iOS finishes it as posted.
 */
export function forgetAccounts(
  { storage, files, parts }: Pick<PostEngineIO, 'storage' | 'files' | 'parts'>,
  keep: string | null,
): void {
  const leaving = storage
    .owners()
    .filter((owner) => owner !== keep)
    .map((owner) => ({ owner, posts: parseVideoPosts(storage.read(owner), owner).posts }));
  const theirs = new Set(leaving.flatMap(({ posts }) => posts.map(({ id }) => id)));
  // The lists go last: closed in between, the next start finds them and clears up the rest.
  files.clear(keep);
  parts.sweep((postId) => keep !== null && !theirs.has(postId));
  for (const { owner, posts } of leaving) {
    const owed = posts.filter(({ stage }) => stage.kind === 'stopping');
    if (owed.length > 0) {
      storage.write(owner, toSave(owed, []));
    } else {
      storage.remove(owner);
    }
  }
}
