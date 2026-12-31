import type { Archive } from '../archive';
import type { ClipRow } from '../catalog';
import type { CheckText } from '../check-questions/types';
import { isClimbers, readFiledBy, weakest, type FiledBy } from '../filed-by';
import { putBack, putBackRefusal, readReviewRecord, type PutBackRefusal, type ReviewRecord } from '../put-back';
import { linkOf } from '../catalog';
import { matchesTrimSource } from '../review-sources';
import { clipsThatLeft, fileReview, lookAtTrimmed, type ReviewClip, type ReviewRow, type ReviewSave } from '../review';
import { trimmedLength } from '../trim-to-file';
import { readClip, readProject, type Attempt, type AttemptProject } from '../types';
import { loginOf } from './login-mark';

/** Undo is offered for this long, unless a new import takes the place of the run first. */
export const undoableMs = 7 * 24 * 60 * 60_000;

/** What a run did with one of its videos. `isDoubted`: a reading of how it ends came in later, and speaks against the label. */
export type Filing = { by: FiledBy; isUndone: boolean; isDoubted: boolean; isChecked: boolean };
export type Filings = ReadonlyMap<string, Filing>;

export type FiledVideo = {
  id: string;
  filedAt: number;
  project: AttemptProject;
  outcome: Attempt['outcome'];
  by: FiledBy;
  /** Why it went there. A key in the `video` namespace, and the time of the log in ms for the screen to format. */
  reason: CheckText;
  /** A check of how it ends spoke against the label since. It stays filed, and `doubtReason` says what was seen. */
  doubt: boolean;
  /** A key in the `video` namespace. */
  doubtReason: CheckText | null;
  /** How long the part is that it was cut to as it was filed. Null for all of it, and once they changed it. */
  trimmedMs: number | null;
  /** Why Undo can't take it back now. Null while it can. */
  refusal: PutBackRefusal | null;
};
/** `not-filed`: this import never filed it, it was taken back already, or it is too long ago. */
export type UndoRefusal = PutBackRefusal | 'not-filed' | 'failed';
export type UndoResult = { isUndone: true } | { isUndone: false; reason: UndoRefusal };

type FiledRow = {
  run: string;
  id: string;
  climb: string;
  label: string;
  /** Null only when the climber decided all of it. */
  loggedAt: number | null;
  filedAt: number;
  review: string;
  payload: string;
  isDoubted: number;
};

/** Of this sign-in, and not too long ago. */
const ofLogin = `FROM import_filings AS filed JOIN import_runs AS runs ON runs.id=filed.run
  WHERE runs.login=? AND filed.filedAt>? AND filed.undoneAt IS NULL`;
const loginNow = (archive: Archive) => [loginOf(archive), Date.now() - undoableMs];

const textOf = (project: AttemptProject | null) => project && JSON.stringify({ ...project, climbName: '' });
/** The answers on it are the ones that were looked at. A name that was found since is no answer. */
const isAsJudged = (now: ReviewRecord, clip: ReviewClip) =>
  now.outcome === clip.outcome &&
  textOf(now.project === null ? null : readProject(JSON.parse(now.project))) === textOf(clip.project) &&
  now.filmedMs === clip.filmedMs &&
  now.durationMs === clip.durationMs &&
  !!now.isTurn === !!clip.needsConfirmation &&
  !!now.isPutBack === !!clip.isPutBack;

/** Nothing about it changed that filing goes by. */
export const sameReview = (one: ReviewClip, other: ReviewClip) =>
  one.outcome === other.outcome &&
  textOf(one.project) === textOf(other.project) &&
  one.filmedMs === other.filmedMs &&
  one.durationMs === other.durationMs &&
  one.sourceRevision === other.sourceRevision &&
  one.link === other.link &&
  one.missing === other.missing;

export type SureVideo = { clip: ReviewClip; save: ReviewSave; by: FiledBy; loggedAt: number | null };

/**
 * Files one video the way Save does, and in the same transaction writes down how to take it back. Without a run in the
 * journal there would be no way back, so then it is not filed. `mayFile` is asked when its turn on the queue comes.
 */
export async function fileVideo(
  archive: Archive,
  run: string,
  { clip, save, by, loggedAt }: SureVideo,
  mayFile: () => boolean,
): Promise<boolean> {
  const { id } = clip;
  const { catalog } = archive;
  const { db } = catalog;
  await lookAtTrimmed(archive, [id], new Map([[id, save]]));
  return archive.run(async () => {
    if (!mayFile()) {
      return false;
    }
    await archive.transaction(async () => {
      const before = await readReviewRecord(db, id);
      const stored = await db.getFirstAsync('SELECT 1 FROM import_runs WHERE id=? AND login=?', [
        run,
        loginOf(archive),
      ]);
      // An edit in Photos can keep the length, and then only the source tells. Without a revision nothing was read of it.
      const isSameVideo = clip.sourceRevision === undefined || (await matchesTrimSource(db, id, clip.sourceRevision));
      if (!before || !stored || !isAsJudged(before, clip) || !isSameVideo) {
        throw new Error('Changed since');
      }
      await fileReview(archive, id, { ...save, filedBy: by });
      const { payload } = (await catalog.find(id)) ?? {};
      if (!payload) {
        throw new Error('Not filed');
      }
      await db.runAsync(
        `INSERT OR REPLACE INTO import_filings(run,id,climb,label,loggedAt,filedAt,review,payload)
         VALUES (?,?,?,?,?,?,?,?)`,
        [run, id, by.climb, by.label, loggedAt, Date.now(), JSON.stringify(before), payload],
      );
      await db.runAsync('UPDATE import_run_videos SET provenance=? WHERE run=? AND clip=?', [weakest(by), run, id]);
    });
    return true;
  });
}

/** For a run that is taken up again. */
export async function readFilings(archive: Archive, run: string): Promise<Filings> {
  const rows = await archive.run(() =>
    archive.catalog.db.getAllAsync<
      Pick<FiledRow, 'id' | 'climb' | 'label' | 'isDoubted'> & { undoneAt: number | null; isChecked: number }
    >('SELECT id,climb,label,undoneAt,isDoubted,isChecked FROM import_filings WHERE run=?', [run]),
  );
  return new Map(
    rows.flatMap(({ id, climb, label, undoneAt, ...filed }) => {
      const by = readFiledBy({ climb, label });
      const [isDoubted, isChecked] = [!!filed.isDoubted, !!filed.isChecked];
      return by ? [[id, { by, isUndone: undoneAt !== null, isDoubted, isChecked }] as const] : [];
    }),
  );
}

/** A video that was filed without the climber's word, with the label it got. */
export type LabelledClip = { clip: ReviewClip; outcome: Attempt['outcome'] };

/**
 * What the run filed by itself and nobody changed since, as it was in review and with the link of now: the check of how
 * videos end can still read these. A video that is not on this phone any more is not one of them, and neither is one
 * whose result they said since (`callAttempt`).
 */
export async function filedClips(archive: Archive, run: string): Promise<LabelledClip[]> {
  const { db } = archive.catalog;
  return archive.run(async () => {
    const rows = await db.getAllAsync<Pick<FiledRow, 'review' | 'payload'> & ReviewRow>(
      `SELECT filed.review,filed.payload,${linkOf('clips')},(SELECT link FROM sources WHERE id=clips.id) AS libraryLink
       FROM import_filings AS filed JOIN clips ON clips.id=filed.id AND clips.payload=filed.payload
       WHERE filed.run=? AND filed.undoneAt IS NULL AND filed.label<>'user' AND clips.state='ready'
        AND json_extract(clips.payload,'$.filedBy.label') IS NOT 'user'
       ORDER BY filed.rowid`,
      [run],
    );
    const clips = clipsThatLeft(
      db,
      rows.map(({ review, payload: _payload, ...link }) => {
        const { copy: _copy, ending: _ending, ...before } = JSON.parse(review) as ReviewRecord;
        return { ...before, ...link, outcome: null };
      }),
    );
    return clips.map((clip, index) => ({ clip, outcome: readClip(JSON.parse(rows[index].payload)).outcome }));
  });
}

/**
 * What was filed without a tap, in the order it was filmed. Not what the climber answered in full, or deleted since. One
 * whose climb they picked and whose result came from its log is in it: they never said the result.
 */
export function listFiled(archive: Archive, isPosting: (id: string) => boolean): Promise<FiledVideo[]> {
  const { catalog } = archive;
  return archive.run(async () => {
    const rows = await catalog.db.getAllAsync<FiledRow>(`SELECT filed.* ${ofLogin}`, loginNow(archive));
    const videos: (FiledVideo & { filmedMs: number })[] = [];
    for (const { id, climb, label, loggedAt, filedAt, review, payload, isDoubted } of rows) {
      const by = readFiledBy({ climb, label });
      const row = by && !isClimbers(by) ? await catalog.find(id) : null;
      const filed = { before: JSON.parse(review) as ReviewRecord, payload };
      const refusal = putBackRefusal(row, filed, isPosting(id));
      if (!by || !row || loggedAt === null || refusal === 'deleted') {
        continue;
      }
      const clip = readClip(JSON.parse(row.payload));
      // Whatever they said about it since settles that.
      const doubt = !!isDoubted && clip.filedBy?.label !== 'user';
      videos.push({
        id,
        filedAt,
        project: { ...readProject(clip), climbName: row.foundName ?? clip.climbName },
        outcome: clip.outcome,
        by,
        reason: { key: 'bulk.logged', times: { time: loggedAt } },
        doubt,
        doubtReason: doubt ? { key: clip.outcome === 'send' ? 'bulk.checkFinish' : 'bulk.possibleSend' } : null,
        trimmedMs: row.payload === payload && !clip.postId ? trimmedLength(clip) : null,
        refusal: refusal === 'stored' && canTakeOut(archive, row) ? null : refusal,
        filmedMs: clip.recordedAt,
      });
    }
    return videos
      .sort((left, right) => left.filmedMs - right.filmedMs)
      .map(({ filmedMs: _filmedMs, ...video }) => video);
  });
}

const excluded = (id: string) => 'exclude:' + id;
/** The movie is on this phone, and the storage that has the other copy is connected. */
const canTakeOut = ({ sync }: Archive, { state }: ClipRow) => !!sync?.enabled && state === 'ready';

type Undoing = { filed: FiledRow; before: ReviewRecord; refusal: PutBackRefusal | null };
export async function findFiled(
  archive: Archive,
  id: string,
  isPosting: (id: string) => boolean,
): Promise<Undoing | null> {
  const { catalog } = archive;
  const sql = `SELECT filed.* ${ofLogin} AND filed.id=?`;
  const filed = await catalog.db.getFirstAsync<FiledRow>(sql, [...loginNow(archive), id]);
  if (!filed) {
    return null;
  }
  const before = JSON.parse(filed.review) as ReviewRecord;
  const row = await catalog.find(id);
  return { filed, before, refusal: putBackRefusal(row, { before, payload: filed.payload }, isPosting(id)) };
}

/**
 * Takes the copy out of their personal storage, the way "remove from storage" does. That also keeps it out from then
 * on, which nobody asked for here. The answer lets it in again, for when it is saved once more or stays filed after all.
 */
export async function takeOutOfStorage(archive: Archive, id: string): Promise<() => Promise<void>> {
  const { catalog, sync } = archive;
  const { row, wasExcluded } = await archive.run(async () => ({
    row: await catalog.find(id),
    wasExcluded: (await catalog.setting(excluded(id))) !== undefined,
  }));
  if (sync && row && canTakeOut(archive, row)) {
    // A removal that failed halfway leaves its digest, so Undo refuses and the next sync puts the copy back.
    await sync.removeRemote(id).catch(() => {});
  }
  return async () => {
    if (!wasExcluded) {
      await archive
        .run(() => catalog.db.runAsync('DELETE FROM preferences WHERE key=?', [excluded(id)]))
        .catch(() => {});
      sync?.schedule();
    }
  };
}

/** All of it in one transaction, or nothing. It never rejects. */
export async function undoFiling(
  archive: Archive,
  id: string,
  isPosting: (id: string) => boolean,
): Promise<UndoResult> {
  const { db } = archive.catalog;
  let reason: UndoRefusal = 'failed';
  let letInAgain: (() => Promise<void>) | null = null;
  try {
    const found = await archive.run(() => findFiled(archive, id, isPosting));
    if (found?.refusal === 'stored') {
      letInAgain = await takeOutOfStorage(archive, id);
    }
    await archive.run(() =>
      archive.transaction(async () => {
        const { filed, before } = (await findFiled(archive, id, isPosting)) ?? {};
        const refusal =
          filed && before
            ? await putBack(archive, { before, payload: filed.payload }, isPosting(id))
            : ('not-filed' as const);
        if (!filed || refusal) {
          reason = refusal ?? 'not-filed';
          throw new Error('Refused');
        }
        const { run } = filed;
        await db.runAsync('UPDATE import_filings SET undoneAt=? WHERE run=? AND id=?', [Date.now(), run, id]);
        await db.runAsync('UPDATE import_run_videos SET provenance=NULL WHERE run=? AND clip=?', [run, id]);
        // Something needs a look again, also when the app is closed before the run hears of it.
        await db.runAsync("UPDATE import_runs SET phase='needs-look' WHERE id=? AND phase='ready'", [run]);
      }),
    );
    return { isUndone: true };
  } catch {
    return { isUndone: false, reason };
  } finally {
    await letInAgain?.();
  }
}
