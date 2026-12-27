import { fields, parseRow, type CatalogDb, type ClipRow } from './catalog';
import { archiveRevision, subscribeArchive } from './changes';
import { postLinks } from './post-links';
import { isUndated } from './review-session';
import type { Attempt } from './types';
import { currentArchive, type Archive } from './use-archive';

const NO_CLIPS: readonly Attempt[] = [];

export type FiledClips = {
  /** By the log they are filed under, the newest first and those without a recording time last. */
  byLog: ReadonlyMap<string, readonly Attempt[]>;
  /** The posted videos that this library also has, whatever they are filed under. */
  postIds: ReadonlySet<string>;
};
type Filed = FiledClips & { archive: Archive; revision: number };

/** Every saved attempt that is filed under a log or was posted, in one read. */
export async function filedClips(db: CatalogDb): Promise<FiledClips> {
  const rows = await db.getAllAsync<ClipRow>(
    `SELECT ${fields} FROM clips
     WHERE state IN ('ready','remote','missing') AND (tick IS NOT NULL OR json_extract(payload,'$.postId') IS NOT NULL
      OR id IN (SELECT value FROM json_each(?)))
     ORDER BY ${isUndated},filmed DESC,id DESC`,
    [JSON.stringify(postLinks.ids())],
  );
  const byLog = new Map<string, Attempt[]>();
  const postIds = new Set<string>();
  for (const row of rows) {
    let clip: Attempt;
    try {
      clip = parseRow(row);
    } catch {
      // One that can't be read must not take the pictures off every other log.
      continue;
    }
    if (clip.postId !== null) {
      postIds.add(clip.postId);
    }
    if (clip.tickUuid !== null) {
      byLog.set(clip.tickUuid, [...(byLog.get(clip.tickUuid) ?? []), clip]);
    }
  }
  return { byLog, postIds };
}

const isSame = (before: readonly Attempt[] | undefined, clips: readonly Attempt[]) =>
  before !== undefined &&
  JSON.stringify(before) === JSON.stringify(clips) &&
  before.every((attempt, index) => !attempt.libraryItem || attempt.libraryItem.matches(clips[index].libraryItem));

/**
 * The saved attempts by log, for every row on screen. The library is read once after each change to it, and
 * only while a row wants to know. A log whose attempts stayed the same keeps its list, so its row stays put.
 */
export function createLogClips() {
  const listeners = new Set<() => void>();
  let filed: Filed | null = null;
  let isReading = false;
  let stop: (() => void) | null = null;
  const become = (next: Filed | null) => {
    if (next !== filed) {
      filed = next;
      listeners.forEach((listener) => listener());
    }
  };
  const read = () => {
    const archive = currentArchive();
    const revision = archiveRevision();
    if (!archive) {
      become(null);
      return;
    }
    if (isReading || listeners.size === 0 || (filed?.archive === archive && filed.revision === revision)) {
      return;
    }
    isReading = true;
    void archive
      .run(() => filedClips(archive.catalog.db))
      .then(({ byLog, postIds }) => {
        const before = filed?.archive === archive ? filed.byLog : null;
        const kept = [...byLog].map(([log, clips]) => {
          const same = before?.get(log);
          return [log, same && isSame(same, clips) ? same : clips] as const;
        });
        if (currentArchive() === archive) {
          become({ archive, revision, byLog: new Map(kept), postIds });
        }
      })
      // The rows go on without: the next change to the library reads again.
      .catch(() => {})
      .finally(() => {
        isReading = false;
        if (archiveRevision() !== revision) {
          read();
        }
      });
  };
  /** Never those of an account that left, however late a row asks. */
  const current = () => (filed && filed.archive === currentArchive() ? filed : null);
  return {
    /** The same list until one of its attempts changes. */
    of: (tickUuid: string): readonly Attempt[] => current()?.byLog.get(tickUuid) ?? NO_CLIPS,
    /** The posted videos this library also has. Null while it isn't read yet. */
    postIds: (): ReadonlySet<string> | null => current()?.postIds ?? null,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      stop ??= subscribeArchive(read);
      read();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          stop?.();
          stop = null;
        }
      };
    },
  };
}

export const logClips = createLogClips();
