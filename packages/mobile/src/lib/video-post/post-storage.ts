import { createMMKV } from 'react-native-mmkv';
import type { PostEngineIO } from './post-engine-io';

// Its own MMKV instance, with two keys per account: the videos in the upload queue, and what is still being made
// ready for it. Each is read once per sign-in, without waiting for anything.
const STORAGE_ID = 'boardsesh-video-posts-v1';

let opened: ReturnType<typeof createMMKV> | null = null;
const storage = () => (opened ??= createMMKV({ id: STORAGE_ID }));

/** A phone that can't read or write its storage still sends the videos of this run. */
function quietly<Answer>(use: () => Answer, otherwise: Answer): Answer {
  try {
    return use();
  } catch {
    return otherwise;
  }
}

const perOwner = (prefix: string): PostEngineIO['storage'] => ({
  read: (owner) => quietly(() => storage().getString(prefix + owner) ?? null, null),
  write: (owner, posts) => quietly(() => storage().set(prefix + owner, posts), undefined),
  remove: (owner) =>
    quietly(() => {
      storage().remove(prefix + owner);
    }, undefined),
  owners: () =>
    quietly(
      () =>
        storage()
          .getAllKeys()
          .flatMap((key) => (key.startsWith(prefix) ? [key.slice(prefix.length)] : [])),
      [],
    ),
});

/** The upload queue's own list. */
export const postStorage = perOwner('posts:');
/** What they said yes to and the queue doesn't have yet (`post-markers.ts`). */
export const jobStorage = perOwner('jobs:');
