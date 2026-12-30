import type { Archive } from '../archive';
import type { CatalogDb } from '../catalog';
import { newPass } from '../check-questions/queue';
import type { CheckPass } from '../check-questions/types';
import { provenances } from '../filed-by';
import { intakeProblems, type ImportProblem } from '../import-job-state';
import { readProject } from '../types';
import { undoableMs } from './filings';
import { loginMark, loginOf } from './login-mark';
import { readPass, writePass } from './pass-words';
import { copyCauses, runPhases, videoStates, type ClimbPreset, type ImportRun, type RunVideo } from './state';

/** The part of a run that a restart needs. Progress, matches and questions are worked out again. */
export type StoredRun = Pick<ImportRun, 'id' | 'startedAt' | 'phase' | 'picked' | 'videos' | 'sessionId' | 'preset'> & {
  /** The phone's jobs of its copies. After a restart nothing is copied in them any more. */
  jobs: readonly string[];
  pass: CheckPass;
  hasStoppedCheck: boolean;
};
type RunRow = {
  id: string;
  startedAt: number;
  phase: string;
  picked: number;
  sessionId: string | null;
  preset: string | null;
  pass: string | null;
  hasStoppedCheck: number;
};
type VideoRow = {
  clip: string | null;
  asset: string | null;
  state: string;
  problem: string | null;
  cause: string | null;
  provenance: string | null;
};

/** One that can't be found is an answer of a newer app, which this one doesn't act on. */
const known = <Known extends string>(all: readonly Known[], word: string | null): Known | null =>
  all.find((one) => one === word) ?? null;
const problems: readonly ImportProblem[] = [...intakeProblems, 'damaged'];

function readPreset(words: string | null): ClimbPreset | null {
  if (words === null) {
    return null;
  }
  const { climb, outcome } = JSON.parse(words) as Partial<ClimbPreset>;
  if (outcome !== undefined && outcome !== 'send' && outcome !== 'try') {
    throw new Error('Invalid preset');
  }
  return { climb: readProject(climb), ...(outcome && { outcome }) };
}

const videoColumns = ({ clipId, assetId, state, problem, cause, provenance }: RunVideo) => [
  clipId,
  assetId,
  state,
  problem,
  cause,
  provenance,
];

/**
 * For an account that signs out or makes way for another one. The videos that came in stay in its library. Works on an
 * archive that is retired already, after its last work and before it closes, whatever the flag says. It never rejects.
 * What it can't delete has the mark of a login that is over, so nobody reads it, and `dropOldRuns` deletes it.
 */
export async function dropRuns(archive: Pick<Archive, 'run' | 'catalog'>): Promise<void> {
  try {
    // Refused by now, and only after whatever was asked before is through.
    await archive.run(async () => {}).catch(() => {});
    // The triggers take the videos of the run along, and the way back for what it filed.
    await archive.catalog.db.runAsync('DELETE FROM import_runs', []);
  } catch {
    // The file is closed or locked.
  }
}

/** For an archive that was just opened: whatever an earlier login left in it, and Undo that ran out. It never rejects. */
export async function dropOldRuns(archive: Pick<Archive, 'run' | 'catalog' | 'key'>): Promise<void> {
  try {
    await archive.run(async () => {
      await archive.catalog.db.runAsync('DELETE FROM import_runs WHERE login IS NOT ?', [loginOf(archive)]);
      await archive.catalog.db.runAsync('DELETE FROM import_filings WHERE filedAt<?', [Date.now() - undoableMs]);
    });
  } catch {
    // The next start tries again, and nobody reads it meanwhile.
  }
}

/**
 * The import of this account, next to its videos. One run: a new one takes the place of the last. A write that
 * fails costs the way back after a restart, and never the import itself.
 */
export class RunJournal {
  constructor(private readonly archive: Archive) {}

  private write(task: (db: CatalogDb) => Promise<void>): Promise<void> {
    const { archive } = this;
    return archive.run(() => archive.transaction(() => task(archive.catalog.db))).catch(() => {});
  }

  /** The run and its videos, all or nothing, instead of any other run. What this one filed stays written down. */
  save({ id, startedAt, phase, picked, videos, sessionId, preset }: ImportRun, jobs: readonly string[]) {
    const login = `${loginMark.make()}/${this.archive.key}`;
    return this.write(async (db) => {
      await db.runAsync('DELETE FROM import_runs WHERE id<>?', [id]);
      await db.runAsync('DELETE FROM import_run_videos WHERE run=?', [id]);
      await db.runAsync('DELETE FROM import_run_jobs WHERE run=?', [id]);
      await db.runAsync(
        `INSERT INTO import_runs(id,login,startedAt,phase,picked,sessionId,preset) VALUES (?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET login=excluded.login,startedAt=excluded.startedAt,phase=excluded.phase,
           picked=excluded.picked,sessionId=excluded.sessionId,preset=excluded.preset`,
        [id, login, startedAt, phase, picked, sessionId, preset && JSON.stringify(preset)],
      );
      for (const [place, video] of videos.entries()) {
        await db.runAsync(
          'INSERT INTO import_run_videos(run,place,clip,asset,state,problem,cause,provenance) VALUES (?,?,?,?,?,?,?,?)',
          [id, place, ...videoColumns(video)],
        );
      }
      for (const job of jobs) {
        await db.runAsync('INSERT INTO import_run_jobs(run,job) VALUES (?,?)', [id, job]);
      }
    });
  }

  phase({ id, phase }: ImportRun) {
    return this.write(async (db) => {
      await db.runAsync('UPDATE import_runs SET phase=? WHERE id=?', [phase, id]);
    });
  }

  pass(runId: string, pass: CheckPass) {
    return this.write(async (db) => {
      await db.runAsync('INSERT OR REPLACE INTO import_run_pass(run,pass) SELECT id,? FROM import_runs WHERE id=?', [
        writePass(pass),
        runId,
      ]);
    });
  }

  checkStopped(runId: string, hasStopped: boolean) {
    return this.write(async (db) => {
      await db.runAsync(
        hasStopped
          ? 'INSERT OR IGNORE INTO import_run_stopped_checks(run) SELECT id FROM import_runs WHERE id=?'
          : 'DELETE FROM import_run_stopped_checks WHERE run=?',
        [runId],
      );
    });
  }

  /** What a check said about videos that were filed before it read them. `isChecked`: it is done with them. */
  mark(runId: string, column: 'isDoubted' | 'isChecked', ids: readonly string[]) {
    return this.write(async (db) => {
      await db.runAsync(
        `UPDATE import_filings SET ${column}=1 WHERE run=? AND id IN (SELECT value FROM json_each(?))`,
        [runId, JSON.stringify(ids)],
      );
    });
  }

  /** The one that just landed or failed. */
  video(runId: string, place: number, video: RunVideo) {
    return this.write(async (db) => {
      await db.runAsync(
        'UPDATE import_run_videos SET clip=?,asset=?,state=?,problem=?,cause=?,provenance=? WHERE run=? AND place=?',
        [...videoColumns(video), runId, place],
      );
    });
  }

  job(runId: string, job: string) {
    return this.write(async (db) => {
      await db.runAsync('INSERT OR IGNORE INTO import_run_jobs(run,job) VALUES (?,?)', [runId, job]);
    });
  }

  /** Null when there is none of this login, or none that this version can read. */
  async read(): Promise<StoredRun | null> {
    const { archive } = this;
    const { db } = archive.catalog;
    const login = loginOf(archive);
    if (login === null) {
      return null;
    }
    try {
      return await archive.run(async () => {
        const row = await db.getFirstAsync<RunRow>(
          `SELECT id,startedAt,phase,picked,sessionId,preset,
             (SELECT pass FROM import_run_pass WHERE run=import_runs.id) AS pass,
             EXISTS(SELECT 1 FROM import_run_stopped_checks WHERE run=import_runs.id) AS hasStoppedCheck
           FROM import_runs WHERE login=? ORDER BY startedAt DESC LIMIT 1`,
          [login],
        );
        const phase = row && known(runPhases, row.phase);
        if (!row || !phase) {
          return null;
        }
        const videos = await db.getAllAsync<VideoRow>(
          'SELECT clip,asset,state,problem,cause,provenance FROM import_run_videos WHERE run=? ORDER BY place',
          [row.id],
        );
        const jobs = await db.getAllAsync<{ job: string }>('SELECT job FROM import_run_jobs WHERE run=?', [row.id]);
        const { id, startedAt, picked, sessionId } = row;
        return {
          id,
          startedAt,
          phase,
          picked,
          sessionId,
          preset: readPreset(row.preset),
          jobs: jobs.map(({ job }) => job),
          pass: row.pass === null ? newPass : readPass(row.pass),
          hasStoppedCheck: row.hasStoppedCheck === 1,
          videos: videos.map(({ clip, asset, state, problem, cause, provenance }) => ({
            clipId: clip,
            assetId: asset,
            state: known(videoStates, state) ?? 'lost',
            problem: known(problems, problem),
            cause: known(copyCauses, cause),
            provenance: known(provenances, provenance),
          })),
        };
      });
    } catch {
      return null;
    }
  }
}
