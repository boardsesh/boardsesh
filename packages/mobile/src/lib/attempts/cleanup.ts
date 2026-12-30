import { File } from 'expo-file-system';
import type { Archive } from './archive';
import { fields, parseRow, type ClipRow } from './catalog';
import { notifyArchive } from './changes';
import { isLinked } from './link-rows';
import type { ReviewClip } from './review';
import { deviceOnly, type Attempt } from './types';

type Recording = { id: string; revision: number; bytes: number };
/** `isElsewhere`: removing it here deletes nothing of the climber's, because the video is in their photos. */
type Removal = Recording & {
  isElsewhere: boolean;
  /** Our copy of a video that may have left their photos, so nothing is left after this. */
  isLastCopy: boolean;
};

/** The row stands for a video that is there. One in the phone's library is not ours to check, or to delete. */
async function intact(archive: Archive, clip: Pick<Recording, 'id' | 'bytes'>) {
  if (await isLinked(archive.catalog.db, clip.id)) {
    return true;
  }
  const movie = archive.movie(clip.id);
  return movie.exists && movie.size === clip.bytes;
}

function sameView(shown: Attempt | undefined, clip: Attempt) {
  return (
    shown?.boardName === clip.boardName &&
    shown.climbUuid === clip.climbUuid &&
    shown.outcome === clip.outcome &&
    shown.tickUuid === clip.tickUuid &&
    shown.angle === clip.angle &&
    shown.recordedAt === clip.recordedAt &&
    shown.isMirror === clip.isMirror
  );
}

/**
 * Freeze exactly what was selected, whichever climbs it is on. No other tick, filter result or later import can
 * enter this plan, and neither can a video that changed since it was on the screen.
 */
export async function planRemoval(archive: Archive, selected: readonly Attempt[]) {
  // They can have deleted the video in their photos since the list was read. Without an answer it can be gone too.
  const copies = selected.flatMap(({ id, isKept }) => (isKept ? [id] : []));
  const seen = copies.length ? await archive.links.look(copies).catch(() => new Set<string>()) : new Set<string>();
  return archive.run(async () => {
    const shown = new Map(selected.map((clip) => [clip.id, clip]));
    const rows = await archive.catalog.db.getAllAsync<ClipRow>(
      `SELECT ${fields} FROM clips WHERE state='ready' AND id IN (SELECT value FROM json_each(?))`,
      [JSON.stringify([...shown.keys()])],
    );
    return rows.flatMap((row): Removal[] => {
      const clip = parseRow(row);
      const { id, bytes, link, isKept } = clip;
      const seenAs = shown.get(id);
      if (!seenAs || !deviceOnly(seenAs) || !deviceOnly(clip) || !sameView(seenAs, clip)) {
        return [];
      }
      const isElsewhere = !!link && (!isKept || (link === 'here' && seen.has(id)));
      return [{ id, revision: row.revision, bytes, isElsewhere, isLastCopy: !!link && !isElsewhere }];
    });
  });
}

/** The same about a video that still waits in review. It has one row, and a copy of ours only when its file is there. */
export async function planReviewRemoval(
  archive: Archive,
  { id, link, bytes }: Pick<ReviewClip, 'id' | 'link' | 'bytes'>,
): Promise<Omit<Removal, 'revision'>> {
  if (!link) {
    return { id, bytes, isElsewhere: false, isLastCopy: false };
  }
  const copy = archive.movie(id);
  if (!copy.exists) {
    return { id, bytes, isElsewhere: true, isLastCopy: false };
  }
  const seen = link === 'here' ? await archive.links.look([id]).catch(() => new Set<string>()) : new Set<string>();
  // The row of a linked video doesn't say how large our copy is.
  return { id, bytes: copy.size ?? bytes, isElsewhere: seen.has(id), isLastCopy: !seen.has(id) };
}

/** Replaying an interrupted delete only touches the private movie named by that intent. */
export async function finishRemoval(archive: Archive, id: string) {
  archive.assertCurrent();
  const movie = archive.movie(id);
  if (movie.exists) {
    movie.delete();
  }
  for (const extension of ['.incoming', '.repair', '.earlier']) {
    const partial = new File(archive.root, id + extension);
    if (partial.exists) {
      partial.delete();
    }
  }
  await archive.links.drop(id);
  await archive.catalog.db.runAsync("DELETE FROM clips WHERE id=? AND state='removing'", [id]);
}

export async function removeConfirmed(archive: Archive, plan: readonly Removal[]) {
  try {
    await archive.run(async () => {
      // A stale last row invalidates the whole confirmation.
      // Check them on the same serial queue before removing the first movie.
      for (const clip of plan) {
        const latest = await archive.catalog.find(clip.id);
        if (
          latest?.state !== 'ready' ||
          latest.synced !== null ||
          latest.digest !== null ||
          latest.revision !== clip.revision ||
          !(await intact(archive, clip))
        ) {
          throw new Error('Selection changed');
        }
      }
      for (const { id } of plan) {
        archive.assertCurrent();
        await archive.catalog.setState(id, 'removing');
        await finishRemoval(archive, id);
      }
    });
  } finally {
    notifyArchive();
  }
}
