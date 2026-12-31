import { coverTime, type VideoTrim } from '@boardsesh/video-edit';
import { File } from 'expo-file-system';
import type { Archive } from './archive';
import { foundName, linkOf, type CatalogDb } from './catalog';
import type { FiledBy } from './filed-by';
import { isLinked, linkedAs } from './link-rows';
import { VideoChanged } from './link-version';
import { bringAlong, isUndated, sessionItCameFrom } from './review-session';
import { notePart } from './import-pipeline/run-parts';
import { filedSources, matchesTrimSource, reviewSources } from './review-sources';
import {
  linkedBytes,
  readClip,
  readMedia,
  readProject,
  validId,
  validTimestamp,
  type AttemptProject,
  type Attempt,
  type LinkState,
} from './types';

export type ReviewClip = {
  id: string;
  filmedMs: number | null;
  addedAt: number;
  missing?: boolean;
  /** Only for a video that stays in the phone's own library. */
  link?: LinkState;
  /** Tells an edit of a linked video. Opaque. */
  version?: string;
  /** Opaque for this review. Changes on relink even if the movies have identical dimensions and length. */
  sourceRevision?: number;
  /** Originals and separate turns need the climber's own answer, even after reopening the inbox. */
  needsConfirmation?: true;
  /**
   * The climber took it back after it was filed (`put-back.ts`). Neither a log nor what was said before that settles it
   * any more, only an answer from after. Any climb and label that are written together take this away.
   */
  isPutBack?: true;
  durationMs: number;
  width: number;
  height: number;
  bytes: number;
  outcome: Attempt['outcome'] | null;
  project: AttemptProject | null;
};

export type ReviewPatch = Partial<Pick<ReviewClip, 'project' | 'outcome'>>;
/** A trim is only applied when filing the accepted videos, never to the inbox: a suggested one waits beside it
 * (`stored-endings.ts`). */
export type ReviewSave = ReviewPatch & {
  trim?: VideoTrim;
  /** Actual normal-speed length even when the climber keeps the entire slow-motion recording. */
  playbackMs?: number;
  trimRevision?: number;
  checkFinishBeforePost?: true;
  /** Left out when the climber saves it. */
  filedBy?: FiledBy;
};
export type ReviewRow = Omit<ReviewClip, 'project' | 'link' | 'version' | 'needsConfirmation' | 'isPutBack'> & {
  isTurn?: number;
  isPutBack?: number;
  project: string | null;
  link?: LinkState | null;
  copy?: string | null;
  libraryLink?: string | null;
  version?: string | null;
  foundName?: string | null;
};
const columns = 'id,filmedMs,addedAt,durationMs,width,height,bytes,outcome,project';
export const visible = "state IN ('ready','missing')";

function checked(clip: ReviewClip): ReviewClip {
  const { id, filmedMs, addedAt, project, outcome } = clip;
  if (!validId(id) || !validTimestamp(addedAt) || (filmedMs !== null && !validTimestamp(filmedMs))) {
    throw new Error('Invalid inbox recording');
  }
  if (outcome !== null && outcome !== 'try' && outcome !== 'send') {
    throw new Error('Invalid outcome');
  }
  return {
    id,
    filmedMs,
    addedAt,
    ...readMedia(clip),
    project: project === null ? null : readProject(project),
    outcome,
  };
}

function decode(row: ReviewRow): ReviewClip {
  const { link, copy, version, foundName: found, isPutBack, ...stored } = row;
  const project = row.project === null ? null : (JSON.parse(row.project) as AttemptProject);
  const clip = checked({ ...stored, project: project && found ? { ...project, climbName: found } : project });
  if (row.isTurn) {
    clip.needsConfirmation = true;
  }
  if (isPutBack) {
    clip.isPutBack = true;
  }
  return link
    ? {
        ...clip,
        link,
        ...(version ? { version } : {}),
        ...(link === 'here' || copy === 'kept' ? {} : { missing: true }),
      }
    : clip;
}

export async function stageReview(db: CatalogDb, clip: ReviewClip) {
  const { id, filmedMs, addedAt, width, height, durationMs, bytes } = checked(clip);
  await db.runAsync(`INSERT INTO review(${columns},state) VALUES (?,?,?,?,?,?,?,NULL,NULL,'importing')`, [
    id,
    filmedMs,
    addedAt,
    durationMs,
    width,
    height,
    bytes,
  ]);
}

export type ReviewTurn = { originalId: string; matchesOriginal: () => Promise<boolean>; signal: AbortSignal };

/** Journal both markers with the new row. Recovery can make the movie visible without another UI visit. */
export async function stageTurn(archive: Archive, clip: ReviewClip, turn: ReviewTurn) {
  const db = archive.catalog.db;
  const staged = await archive.transaction(async () => {
    if (!(await turn.matchesOriginal())) {
      return false;
    }
    archive.assertCurrent();
    if (turn.signal.aborted) {
      throw new Error('Import cancelled');
    }
    await stageReview(db, clip);
    await db.runAsync('INSERT OR IGNORE INTO review_turns(id) VALUES (?),(?)', [turn.originalId, clip.id]);
    await notePart(db, turn.originalId, clip.id);
    bringAlong(turn.originalId, clip.id);
    return true;
  });
  if (!staged) {
    throw new VideoChanged();
  }
}

export type FiledLog = {
  send?: number;
  attempts?: ReadonlySet<number>;
  /** The earliest send. 0 when one of them has no filming time, so nothing can be said to come before it. */
  firstSend?: number;
  /** There is an attempt too, whenever it was filmed. `attempts` only has those that can matter to the order. */
  hasTry?: true;
  /** The climber never said that any of its sends is one. It was filed because no other video of the log was known. */
  isSendUnconfirmed?: true;
};

/** Keep the latest send per log and dated attempts that could tie or follow a video still in review. */
export async function filedOutcomes(db: CatalogDb): Promise<ReadonlyMap<string, FiledLog>> {
  const rows = await db.getAllAsync<{ tick: string; filmed: number; sent: number }>(
    `SELECT tick,filmed,sent FROM clips WHERE tick IS NOT NULL AND
      (sent=1 OR (filmed >= (SELECT MIN(filmedMs) FROM review WHERE ${visible})
        AND NOT (${isUndated})))`,
    [],
  );
  const logs = await db.getAllAsync<{ tick: string; firstSend: number | null; hasTry: number; isUnsure: number }>(
    `SELECT tick,MIN(CASE WHEN sent=1 THEN CASE WHEN ${isUndated} THEN 0 ELSE filmed END END) AS firstSend,
      MIN(sent)=0 AS hasTry,
      MAX(sent=1 AND COALESCE(json_extract(payload,'$.filedBy.label'),'user')='user')=0 AS isUnsure
     FROM clips WHERE tick IS NOT NULL GROUP BY tick`,
    [],
  );
  const filed = new Map<string, Omit<FiledLog, 'attempts'> & { attempts?: Set<number> }>();
  for (const { tick, firstSend, hasTry, isUnsure } of logs) {
    filed.set(tick, {
      ...(firstSend !== null && { firstSend, ...(isUnsure && { isSendUnconfirmed: true }) }),
      ...(hasTry && { hasTry: true }),
    });
  }
  for (const { tick, filmed, sent } of rows) {
    const log = filed.get(tick) ?? {};
    if (sent) {
      log.send = Math.max(log.send ?? filmed, filmed);
    } else {
      log.attempts ??= new Set();
      log.attempts.add(filmed);
    }
    filed.set(tick, log);
  }
  return filed;
}

export async function reviewClips(db: CatalogDb) {
  const rows = await db.getAllAsync<ReviewRow>(
    `SELECT ${columns},${linkOf('review')},(SELECT link FROM sources WHERE id=review.id) AS libraryLink,
      EXISTS(SELECT 1 FROM review_turns WHERE id=review.id) AS isTurn,
      EXISTS(SELECT 1 FROM review_put_back WHERE id=review.id) AS isPutBack,${foundName('project')}
     FROM review WHERE ${visible} ORDER BY filmedMs IS NULL,filmedMs,addedAt,rowid`,
    [],
  );
  return withRevisions(rows, reviewSources(db, rows));
}

const withRevisions = (rows: readonly ReviewRow[], revision: (id: string) => number | undefined) =>
  rows.map((row) => {
    const clip = decode(row);
    const sourceRevision = revision(row.id);
    return sourceRevision ? { ...clip, sourceRevision } : clip;
  });

/** Videos that left review, from what they were there and the link they have now. All that still matter, at once. */
export const clipsThatLeft = (db: CatalogDb, rows: readonly ReviewRow[]) => withRevisions(rows, filedSources(db, rows));

export async function reviewSummary(db: CatalogDb) {
  return (
    (await db.getFirstAsync<{ count: number; bytes: number }>(
      `SELECT COUNT(*) AS count, COALESCE(SUM(CASE WHEN state='ready' AND bytes>${linkedBytes} THEN bytes ELSE 0 END),0) AS bytes
     FROM review WHERE ${visible}`,
      [],
    )) ?? { count: 0, bytes: 0 }
  );
}

/**
 * The same size, length and filming time: this video is already here, waiting or saved. One whose file is
 * gone does not count, because picking it again is how it comes back. The size of a linked one is not known.
 */
export async function findRecording(
  archive: Archive,
  video: Pick<ReviewClip, 'bytes' | 'width' | 'height' | 'durationMs'> & { filmedMs: number },
) {
  const { bytes, durationMs, filmedMs } = video;
  const rows = await archive.catalog.db.getAllAsync<{ id: string; state: string }>(
    `SELECT id,state FROM review WHERE bytes=? AND durationMs=? AND filmedMs=? AND ${visible}
     UNION ALL SELECT id,state FROM clips WHERE bytes=? AND json_extract(payload,'$.durationMs')=? AND filmed=?
       AND state IN ('ready','remote','missing')`,
    [bytes, durationMs, filmedMs, bytes, durationMs, filmedMs],
  );
  const copy = rows.find(({ id, state }) => {
    const file = archive.movie(id);
    return state === 'remote' || (file.exists && file.size === bytes);
  });
  return copy?.id ?? linkedAs(archive.catalog.db, video);
}

async function find(db: CatalogDb, id: string) {
  const row = await db.getFirstAsync<ReviewRow>(`SELECT ${columns} FROM review WHERE id=? AND ${visible}`, [id]);
  if (!row) {
    throw new Error('Recording no longer in inbox');
  }
  return decode(row);
}

export async function editReview(db: CatalogDb, id: string, patch: ReviewPatch) {
  const clip = await find(db, id);
  // A patch never changes a recording's ID, original time, or media attributes.
  const { project, outcome } = checked({ ...clip, ...patch });
  await db.runAsync('UPDATE review SET project=?,outcome=? WHERE id=?', [
    project === null ? null : JSON.stringify(project),
    outcome,
    id,
  ]);
}

/** Asks Photos about the ones that get a trim, before the transaction. `fileReview` checks the version again inside it. */
export async function lookAtTrimmed(
  archive: Archive,
  ids: readonly string[],
  accepted?: ReadonlyMap<string, ReviewSave>,
) {
  const linked = ids.filter((id) => accepted?.get(id)?.trimRevision);
  if (linked.length) {
    const seen = await archive.links.look(linked);
    if (linked.some((id) => !seen.has(id))) {
      throw new VideoChanged();
    }
  }
}

/** Called inside the same transaction for every selected recording. The movie never moves. */
export async function fileReview(archive: Archive, id: string, accepted?: ReviewSave) {
  const { catalog } = archive;
  if (accepted) {
    await editReview(catalog.db, id, accepted);
  }
  const clip = await find(catalog.db, id);
  const { project, outcome } = clip;
  const file = archive.movie(id);
  // A linked video that is out of reach can come back, and what the climber says about it is worth keeping.
  const isThere = (file.exists && file.size === clip.bytes) || (await isLinked(catalog.db, id));
  if (!project || !outcome || !isThere) {
    throw new Error('Recording incomplete');
  }
  const trim = accepted?.trim;
  const playbackMs = accepted?.playbackMs;
  if (playbackMs !== undefined && (!accepted?.trimRevision || playbackMs >= clip.durationMs)) {
    throw new VideoChanged();
  }
  if ((trim || playbackMs !== undefined) && !(await matchesTrimSource(catalog.db, id, accepted?.trimRevision))) {
    throw new VideoChanged();
  }
  const durationMs = playbackMs ?? clip.durationMs;
  const attempt = readClip({
    ...project,
    ...readMedia(clip),
    durationMs,
    id,
    recordedAt: clip.filmedMs ?? clip.addedAt,
    ...(clip.filmedMs === null && { undated: { sessionId: sessionItCameFrom(id) } }),
    outcome,
    attemptNumber: await catalog.nextNumber(project),
    startMs: trim?.startMs ?? 0,
    endMs: trim?.endMs ?? durationMs,
    coverMs: trim ? coverTime({ trim, coverAtMs: null }) : 0,
    postId: null,
    ...(accepted?.filedBy && { filedBy: accepted.filedBy }),
  });
  await catalog.db.runAsync('DELETE FROM review WHERE id=?', [id]);
  await catalog.stage(attempt);
  if (outcome === 'send' && accepted?.checkFinishBeforePost) {
    await catalog.db.runAsync('INSERT INTO post_finish_checks(id) VALUES (?)', [id]);
  }
  await catalog.setState(id, 'ready');
}

/** A committed discard intent is replayable even after the file itself was removed. */
export async function discardReview(archive: Archive, id: string) {
  const { catalog } = archive;
  const row = await catalog.db.getFirstAsync<{ state: string }>('SELECT state FROM review WHERE id=?', [id]);
  if (!row || row.state === 'importing' || (await catalog.find(id))) {
    throw new Error('Recording no longer in inbox');
  }
  archive.assertCurrent();
  await catalog.db.runAsync("UPDATE review SET state='removing' WHERE id=?", [id]);
  archive.assertCurrent();
  const movie = archive.movie(id);
  const incoming = new File(archive.root, id + '.incoming');
  const copy = new File(archive.root, id + '.copy');
  for (const file of [movie, incoming, copy]) {
    if (file.exists) {
      file.delete();
    }
  }
  await archive.links.drop(id);
  await catalog.db.runAsync("DELETE FROM review WHERE id=? AND state='removing'", [id]);
}
