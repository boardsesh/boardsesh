import type { PostEngineIO } from '../post-engine-io';

/** A phone's storage, which outlives the app. */
export function fakeStorage(kept = new Map<string, string>()): PostEngineIO['storage'] {
  return {
    read: (owner) => kept.get(owner) ?? null,
    write: (owner, saved) => void kept.set(owner, saved),
    remove: (owner) => void kept.delete(owner),
    owners: () => [...kept.keys()],
  };
}
