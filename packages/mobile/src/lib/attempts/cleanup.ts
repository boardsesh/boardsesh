import { File } from 'expo-file-system';
import type { Archive } from './archive';
import { parseRow, type ClipRow } from './catalog';
import { notifyArchive } from './changes';
import type { Attempt } from './types';

type Removal = { id: string; revision: number; bytes: number };

/** Only ever plan exact IDs, scoped to the one project the climber can see. */
export function planRemoval(archive: Archive, selected: readonly Attempt[], keepSelected: boolean) {
  return archive.run(async () => {
    const [first] = selected;
    if (!first) {
      return [];
    }
    const ids = new Set(selected.map((clip) => clip.id));
    const rows = await archive.catalog.db.getAllAsync<ClipRow>(
      "SELECT payload,state,revision,digest,synced FROM clips WHERE board=? AND climb=? AND state IN ('ready','missing','remote')",
      [first.boardName, first.climbUuid],
    );
    const clips = rows.map((row) => ({ ...parseRow(row), revision: row.revision }));
    if (keepSelected && !clips.some((clip) => clip.outcome === 'send' && ids.has(clip.id))) {
      return [];
    }
    return clips
      .filter(
        (clip) =>
          clip.local &&
          !clip.cloud &&
          !clip.transferPending &&
          (keepSelected ? clip.outcome === 'try' && !ids.has(clip.id) : ids.has(clip.id)),
      )
      .map(({ id, revision, bytes }) => ({ id, revision, bytes }));
  });
}

/** Replaying an interrupted delete only touches the private movie named by that intent. */
export async function finishRemoval(archive: Archive, id: string) {
  archive.assertCurrent();
  const movie = archive.movie(id);
  if (movie.exists) {
    movie.delete();
  }
  const partial = new File(archive.root, id + '.incoming');
  if (partial.exists) {
    partial.delete();
  }
  await archive.catalog.db.runAsync("DELETE FROM clips WHERE id=? AND state='removing'", [id]);
}

export async function removeConfirmed(archive: Archive, plan: readonly Removal[]) {
  try {
    for (const { id, revision } of plan) {
      await archive.run(async () => {
        const latest = await archive.catalog.find(id);
        if (
          latest?.state !== 'ready' ||
          latest.synced !== null ||
          latest.digest !== null ||
          latest.revision !== revision
        ) {
          throw new Error('Selection changed');
        }
        archive.assertCurrent();
        await archive.catalog.setState(id, 'removing');
        await finishRemoval(archive, id);
      });
    }
  } finally {
    notifyArchive();
  }
}
