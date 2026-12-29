// What a check of how videos end found, kept beside the videos it is about: one row per video in review, in the
// archive's own database on this phone. Never in the list for other phones, in personal storage or on the server.
// The triggers in `endings-schema.ts` drop a row with its video, and as soon as the video itself is another one.

import type { VideoTrim } from '@boardsesh/video-edit';
import type { Reading } from './ending-scan-readings';
import type { ScanIssue } from './read-ending';
import type { ReviewClip } from './review';
import type { Ending, EndingPriority } from './review-groups';
import { isTrimSource, matchesTrimSource, renewSources, type SourceRow } from './review-sources';
import type { Archive } from './use-archive';

/** Raise it when a check starts to say something else. Readings of another format are made again. */
const FORMAT = 1;
const STATES: readonly unknown[] = ['checked', 'skipped', 'interrupted'] satisfies Reading['state'][];
const PRIORITIES: readonly unknown[] = ['possible', 'check', 'replay'] satisfies EndingPriority[];
const ISSUES: Record<ScanIssue, true> = {
  cloud: true,
  access: true,
  open: true,
  duration: true,
  verification: true,
  unreadable: true,
  unknown: true,
};

type Fields = Record<string, unknown>;
type StoredRow = { id: string; reading: string; isTrimUsed: number | null; sourceId: string | null } & Omit<
  SourceRow,
  'id'
>;

const fieldsOf = (stored: unknown): Fields | null =>
  typeof stored === 'object' && stored !== null ? (stored as Fields) : null;
const isLength = (stored: unknown): stored is number => Number.isSafeInteger(stored) && Number(stored) > 0;

function encode(reading: Reading): string {
  const { listedMs, state, issue, awaitingRead, bystander, playbackMs, verifiedOpening, hint, opening } = reading;
  return JSON.stringify({
    format: FORMAT,
    listedMs,
    // How hot the phone was says nothing about the next time the app opens.
    state: state === 'cooling' ? 'interrupted' : state,
    issue,
    awaitingRead,
    bystander,
    playbackMs,
    openedMs: verifiedOpening?.durationMs,
    hint,
    opening,
  });
}

function decodeTrim(stored: unknown, listedMs: number): VideoTrim | undefined {
  const { startMs, endMs } = fieldsOf(stored) ?? {};
  const isInside =
    Number.isSafeInteger(startMs) &&
    Number.isSafeInteger(endMs) &&
    Number(startMs) >= 0 &&
    Number(startMs) < Number(endMs) &&
    Number(endMs) <= listedMs;
  return isInside ? { startMs: Number(startMs), endMs: Number(endMs) } : undefined;
}

function decodeHint(stored: unknown, listedMs: number): Ending | undefined {
  const { priority, loop, trim, ...flags } = fieldsOf(stored) ?? {};
  if (!PRIORITIES.includes(priority)) {
    return undefined;
  }
  const needsConfirmation = flags.needsConfirmation === true && { needsConfirmation: true as const };
  if (!Array.isArray(loop) || loop.length !== 2 || !loop.every(Number.isFinite)) {
    return { priority: 'check', ...needsConfirmation };
  }
  const cut = decodeTrim(trim, listedMs);
  return {
    priority: priority as EndingPriority,
    loop: [loop[0], loop[1]],
    ...needsConfirmation,
    ...(flags.confirmLoggedAttempt === true && { confirmLoggedAttempt: true }),
    ...(flags.checkLoggedSend === true && { checkLoggedSend: true }),
    ...(cut && { trim: cut }),
  };
}

/** Null for one that this app can't read. The video is then checked again. */
function decode({ reading, isTrimUsed }: StoredRow, sourceRevision: number | undefined): Reading | null {
  let stored: Fields | null;
  try {
    stored = fieldsOf(JSON.parse(reading));
  } catch {
    return null;
  }
  if (stored?.format !== FORMAT || !isLength(stored.listedMs) || !STATES.includes(stored.state)) {
    return null;
  }
  const { listedMs, issue, playbackMs, openedMs } = stored;
  return {
    sourceRevision,
    listedMs,
    state: stored.state as Reading['state'],
    issue: typeof issue === 'string' && Object.hasOwn(ISSUES, issue) ? (issue as ScanIssue) : undefined,
    awaitingRead: stored.awaitingRead === true,
    bystander: stored.bystander === true,
    playbackMs: isLength(playbackMs) ? playbackMs : undefined,
    verifiedOpening: isLength(openedMs) ? { durationMs: openedMs } : undefined,
    hint: decodeHint(stored.hint, listedMs),
    opening: decodeTrim(stored.opening, listedMs),
    ...(isTrimUsed !== null && { isTrimUsed: isTrimUsed === 1 }),
  };
}

const reported = new WeakSet<Archive>();
/** The check goes on in memory. Once per archive, and never with what SQLite said: that can carry a path. */
function failedToKeep(archive: Archive, op: 'read' | 'write') {
  if (reported.has(archive) || !archive.current()) {
    return;
  }
  reported.add(archive);
  void import('../error-reporting')
    .then(({ reportHandledError }) =>
      reportHandledError(new Error('A video check could not be kept on the phone'), {
        level: 'warning',
        tags: { source: 'ending-scan', op },
      }),
    )
    .catch(() => {});
}

/** What is known about these videos, each only for the version that the review has now. Empty when it can't be read. */
export async function storedReadings(
  archive: Archive,
  clips: readonly ReviewClip[],
): Promise<ReadonlyMap<string, Reading>> {
  const found = new Map<string, Reading>();
  try {
    const revisions = new Map(clips.map(({ id, sourceRevision }) => [id, sourceRevision]));
    await archive.run(async () => {
      const { db } = archive.catalog;
      const rows = await db.getAllAsync<StoredRow>(
        `SELECT review_endings.id,reading,isTrimUsed,sources.id AS sourceId,sources.link AS libraryLink,
           sources.state AS link,version,copy
         FROM review_endings LEFT JOIN sources ON sources.id=review_endings.id
         WHERE review_endings.id IN (SELECT value FROM json_each(?))`,
        [JSON.stringify([...revisions.keys()])],
      );
      for (const row of rows) {
        const sourceRevision = revisions.get(row.id);
        const reading = isTrimSource(db, row.id, row.sourceId === null ? null : row, sourceRevision)
          ? decode(row, sourceRevision)
          : null;
        if (reading) {
          found.set(row.id, reading);
        }
      }
    });
  } catch {
    failedToKeep(archive, 'read');
    return new Map();
  }
  return found;
}

/** Nothing is kept of a video that left the review, or became another one, while it was read. Never rejects. */
export async function keepReading(archive: Archive, id: string, reading: Reading): Promise<void> {
  try {
    await archive.run(async () => {
      const { db } = archive.catalog;
      if (await matchesTrimSource(db, id, reading.sourceRevision)) {
        // A new reading has a new suggestion, which nobody answered yet.
        await db.runAsync(
          `INSERT INTO review_endings(id,reading,isTrimUsed) SELECT id,?,NULL FROM review WHERE id=? AND state<>'removing'
           ON CONFLICT(id) DO UPDATE SET reading=excluded.reading,isTrimUsed=NULL`,
          [encode(reading), id],
        );
      }
    });
  } catch {
    failedToKeep(archive, 'write');
  }
}

/**
 * For videos that became others in a way their rows can't say. `isShown`: a review may have what was dropped on screen.
 * Null when it failed, and the next look tries again. Never rejects.
 */
export async function forgetReadings(archive: Archive, ids: readonly string[]): Promise<{ isShown: boolean } | null> {
  try {
    return await archive.run(async () => {
      const { db } = archive.catalog;
      const listed = [JSON.stringify(ids)];
      const which = 'review_endings WHERE id IN (SELECT value FROM json_each(?))';
      // Most of these are attempts that left the review long ago, and for them nothing is written.
      if (await db.getFirstAsync(`SELECT id FROM ${which}`, listed)) {
        await db.runAsync(`DELETE FROM ${which}`, listed);
      }
      return { isShown: renewSources(db, ids) };
    });
  } catch {
    failedToKeep(archive, 'write');
    return null;
  }
}

/** Whether they took the suggested trims of these videos. Undefined: not answered. Never rejects. */
export async function keepTrimAnswer(
  archive: Archive,
  ids: readonly string[],
  isUsed: boolean | undefined,
): Promise<void> {
  try {
    await archive.run(() =>
      archive.catalog.db.runAsync(
        'UPDATE review_endings SET isTrimUsed=? WHERE id IN (SELECT value FROM json_each(?))',
        [isUsed === undefined ? null : Number(isUsed), JSON.stringify(ids)],
      ),
    );
  } catch {
    failedToKeep(archive, 'write');
  }
}

/** The account signed out. Only as the last work of `Archive.close`: the archive's own queue is shut by then. */
export async function dropReadings({ catalog }: Archive): Promise<void> {
  await catalog.db.runAsync('DELETE FROM review_endings', []).catch(() => {});
}
