import type { Archive } from './archive';
import { parseRow } from './catalog';
import { isSameVideo } from './link-version';
import type { Attempt } from './types';

/** A locked or damaged copy must not lend its identity or old trim to a different edit. */
export async function originalWhenDamaged(archive: Archive, clip: Attempt): Promise<Attempt> {
  const row = await archive.catalog.find(clip.id);
  if (row && isSameVideo(row.version, row.copyVersion)) {
    return parseRow({ ...row, copy: null });
  }
  return { ...clip, isKept: undefined, libraryItem: undefined, local: false };
}

/** On the archive queue, including inside the publication transaction. Never repair files here. */
export async function playableAttempts(archive: Archive, ids: readonly string[]) {
  const clips = await archive.catalog.byIds(ids);
  for (const [index, clip] of clips.entries()) {
    if (clip.isKept && !archive.uri(clip.id)) {
      clips[index] = await originalWhenDamaged(archive, clip);
    }
  }
  return clips;
}
