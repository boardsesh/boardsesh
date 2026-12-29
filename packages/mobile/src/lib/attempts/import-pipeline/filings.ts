import type { Archive } from '../archive';
import type { CheckText } from '../check-questions/types';
import { isClimbers, readFiledBy, weakest, type FiledBy } from '../filed-by';
import { putBack, putBackRefusal, readReviewRecord, type PutBackRefusal, type ReviewRecord } from '../put-back';
import { fileReview, lookAtTrimmed, type ReviewClip, type ReviewSave } from '../review';
import { readClip, readProject, type Attempt, type AttemptProject } from '../types';
import { loginOf } from './login-mark';

/** Undo is offered for this long, unless a new import takes the place of the run first. */
export const undoableMs = 7 * 24 * 60 * 60_000;

/** What a run did with one of its videos. */
export type Filing = { by: FiledBy; isUndone: boolean };
export type Filings = ReadonlyMap<string, Filing>;

export type FiledVideo = {
  id: string;
  filedAt: number;
  project: AttemptProject;
  outcome: Attempt['outcome'];
  by: FiledBy;
  /** Why it went there. A key in the `video` namespace, and the time of the log in ms for the screen to format. */
  reason: CheckText;
  /** Why Undo can't take it back any more. Null while it can. */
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
};

/** Of this sign-in, and not too long ago. */
const ofLogin = `FROM import_run_filed AS filed JOIN import_runs AS runs ON runs.id=filed.run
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
      if (!before || !stored || !isAsJudged(before, clip)) {
        throw new Error('Changed since');
      }
      await fileReview(archive, id, { ...save, filedBy: by });
      const { payload } = (await catalog.find(id)) ?? {};
      if (!payload) {
        throw new Error('Not filed');
      }
      await db.runAsync(
        `INSERT OR REPLACE INTO import_run_filed(run,id,climb,label,loggedAt,filedAt,review,payload)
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
    archive.catalog.db.getAllAsync<{ id: string; climb: string; label: string; undoneAt: number | null }>(
      'SELECT id,climb,label,undoneAt FROM import_run_filed WHERE run=?',
      [run],
    ),
  );
  return new Map(
    rows.flatMap(({ id, climb, label, undoneAt }) => {
      const by = readFiledBy({ climb, label });
      return by ? [[id, { by, isUndone: undoneAt !== null }] as const] : [];
    }),
  );
}

/** What was filed without a tap, in the order it was filmed. Not what the climber answered, or deleted since. */
export function listFiled(archive: Archive): Promise<FiledVideo[]> {
  const { catalog } = archive;
  return archive.run(async () => {
    const rows = await catalog.db.getAllAsync<FiledRow>(`SELECT filed.* ${ofLogin}`, loginNow(archive));
    const videos: (FiledVideo & { filmedMs: number })[] = [];
    for (const { id, climb, label, loggedAt, filedAt, review, payload } of rows) {
      const by = readFiledBy({ climb, label });
      const row = by && !isClimbers(by) ? await catalog.find(id) : null;
      const refusal = putBackRefusal(row, { before: JSON.parse(review) as ReviewRecord, payload });
      if (!by || !row || loggedAt === null || refusal === 'deleted') {
        continue;
      }
      const clip = readClip(JSON.parse(row.payload));
      videos.push({
        id,
        filedAt,
        project: { ...readProject(clip), climbName: row.foundName ?? clip.climbName },
        outcome: clip.outcome,
        by,
        reason: { key: 'bulk.logged', times: { time: loggedAt } },
        refusal,
        filmedMs: clip.recordedAt,
      });
    }
    return videos
      .sort((left, right) => left.filmedMs - right.filmedMs)
      .map(({ filmedMs: _filmedMs, ...video }) => video);
  });
}

/** All of it in one transaction, or nothing. It never rejects. */
export async function undoFiling(archive: Archive, id: string): Promise<UndoResult> {
  const { db } = archive.catalog;
  let reason: UndoRefusal = 'failed';
  try {
    await archive.run(() =>
      archive.transaction(async () => {
        const filed = await db.getFirstAsync<FiledRow>(`SELECT filed.* ${ofLogin} AND filed.id=?`, [
          ...loginNow(archive),
          id,
        ]);
        const refusal = filed
          ? await putBack(archive, { before: JSON.parse(filed.review) as ReviewRecord, payload: filed.payload })
          : 'not-filed';
        if (!filed || refusal) {
          reason = refusal ?? 'not-filed';
          throw new Error('Refused');
        }
        const { run } = filed;
        await db.runAsync('UPDATE import_run_filed SET undoneAt=? WHERE run=? AND id=?', [Date.now(), run, id]);
        await db.runAsync('UPDATE import_run_videos SET provenance=NULL WHERE run=? AND clip=?', [run, id]);
        // Something needs a look again, also when the app is closed before the run hears of it.
        await db.runAsync("UPDATE import_runs SET phase='needs-look' WHERE id=? AND phase='ready'", [run]);
      }),
    );
    return { isUndone: true };
  } catch {
    return { isUndone: false, reason };
  }
}
