import { File } from 'expo-file-system';
import type { Archive } from './archive';
import { fields, parseRow, type ClipRow } from './catalog';
import { notifyArchive } from './changes';
import { isLinked } from './link-rows';
import type { Attempt } from './types';

type Recording = { id: string; revision: number; bytes: number };
/** `isElsewhere`: removing it here deletes nothing of the climber's, because the video is in their photos. */
type Removal = Recording & {
  retainedSend?: Recording;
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
    shown?.outcome === clip.outcome &&
    shown.tickUuid === clip.tickUuid &&
    shown.angle === clip.angle &&
    shown.recordedAt === clip.recordedAt &&
    shown.isMirror === clip.isMirror
  );
}

const deviceOnly = (clip: Attempt) => (clip.local || !!clip.link) && !clip.cloud && !clip.transferPending;

/** Freeze the loaded page IDs. No other tick, filter result or later import can enter this plan. */
export async function planRemoval(
  archive: Archive,
  selected: readonly Attempt[],
  keepSelected: boolean,
  displayed: readonly Attempt[] = selected,
) {
  // They can have deleted the video in their photos since the list was read. Without an answer it can be gone too.
  const copies = displayed.flatMap(({ id, isKept }) => (isKept ? [id] : []));
  const seen = copies.length ? await archive.links.look(copies).catch(() => new Set<string>()) : new Set<string>();
  return archive.run(async () => {
    const [first] = selected;
    const visible = new Map(displayed.map((clip) => [clip.id, clip]));
    const ids = new Set(selected.map((clip) => clip.id));
    if (!first || selected.some((clip) => !sameView(visible.get(clip.id), clip))) {
      return [];
    }
    const rows = await archive.catalog.db.getAllAsync<ClipRow>(
      `SELECT ${fields} FROM clips
       WHERE board=? AND climb=? AND state='ready' AND id IN (SELECT value FROM json_each(?))`,
      [first.boardName, first.climbUuid, JSON.stringify(keepSelected ? [...visible.keys()] : [...ids])],
    );
    const clips = rows.map((row) => ({ ...parseRow(row), revision: row.revision }));
    let retainedSend: (typeof clips)[number] | undefined;
    for (const clip of keepSelected ? clips : []) {
      const shown = visible.get(clip.id);
      if (
        ids.has(clip.id) &&
        shown?.local &&
        sameView(shown, clip) &&
        clip.outcome === 'send' &&
        (await intact(archive, clip))
      ) {
        retainedSend = clip;
        break;
      }
    }
    if (keepSelected && !retainedSend) {
      return [];
    }
    return clips
      .filter((clip) => {
        const shown = visible.get(clip.id);
        return (
          shown &&
          deviceOnly(shown) &&
          deviceOnly(clip) &&
          sameView(shown, clip) &&
          (!keepSelected || (clip.outcome === 'try' && !ids.has(clip.id)))
        );
      })
      .map(({ id, revision, bytes, link, isKept }) => {
        const isElsewhere = !!link && (!isKept || (link === 'here' && seen.has(id)));
        return { id, revision, bytes, retainedSend, isElsewhere, isLastCopy: !!link && !isElsewhere };
      });
  });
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
      // A stale last row or a missing send invalidates the whole confirmation.
      // Check them on the same serial queue before removing the first movie.
      const retained = plan[0]?.retainedSend;
      if (retained) {
        const row = await archive.catalog.find(retained.id);
        if (row?.state !== 'ready' || row.revision !== retained.revision || !(await intact(archive, retained))) {
          throw new Error('Send changed');
        }
      }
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
