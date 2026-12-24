import { createMMKV } from 'react-native-mmkv';
import type { PostEngineIO } from './post-engine-io';

// Its own MMKV instance, one key per account. Read once per sign-in, without waiting for anything.
const STORAGE_ID = 'boardsesh-video-posts-v1';
const PREFIX = 'posts:';
const keyOf = (owner: string) => `${PREFIX}${owner}`;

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

export const postStorage = {
  read: (owner: string) => quietly(() => storage().getString(keyOf(owner)) ?? null, null),
  write: (owner: string, posts: string) => quietly(() => storage().set(keyOf(owner), posts), undefined),
  remove: (owner: string) =>
    quietly(() => {
      storage().remove(keyOf(owner));
    }, undefined),
  owners: () =>
    quietly(
      () =>
        storage()
          .getAllKeys()
          .flatMap((key) => (key.startsWith(PREFIX) ? [key.slice(PREFIX.length)] : [])),
      [],
    ),
} satisfies PostEngineIO['storage'];
