import type { Archive } from '../archive';
import type { CatalogDb } from '../catalog';
import { intakeProblems, type ImportProblem } from '../import-job-state';
import { readProject } from '../types';
import {
  copyCauses,
  provenances,
  runPhases,
  videoStates,
  type ClimbPreset,
  type ForcedCopies,
  type ImportRun,
  type RunVideo,
} from './state';

/** The part of a run that a restart needs. Progress, matches and questions are worked out again. */
export type StoredRun = Pick<
  ImportRun,
  'id' | 'startedAt' | 'phase' | 'picked' | 'videos' | 'copies' | 'sessionId' | 'preset'
>;
type RunRow = {
  id: string;
  startedAt: number;
  phase: string;
  picked: number;
  copies: string;
  sessionId: string | null;
  preset: string | null;
};
type VideoRow = {
  clip: string | null;
  asset: string | null;
  state: string;
  problem: string | null;
  provenance: string | null;
};

/** One that can't be found is an answer of a newer app, which this one doesn't act on. */
const known = <Known extends string>(all: readonly Known[], word: string | null): Known | null =>
  all.find((one) => one === word) ?? null;
const problems: readonly ImportProblem[] = [...intakeProblems, 'damaged'];

function readCopies(words: string): ForcedCopies {
  const counts = JSON.parse(words) as Partial<Record<string, unknown>> | null;
  return Object.fromEntries(
    copyCauses.flatMap((cause) => {
      const count = counts?.[cause];
      return typeof count === 'number' && count > 0 ? [[cause, count]] : [];
    }),
  );
}
function readPreset(words: string | null): ClimbPreset | null {
  if (words === null) {
    return null;
  }
  const { climb, outcome } = JSON.parse(words) as Partial<ClimbPreset>;
  if (outcome !== 'send' && outcome !== 'try') {
    throw new Error('Invalid preset');
  }
  return { climb: readProject(climb), outcome };
}

const videoColumns = ({ clipId, assetId, state, problem, provenance }: RunVideo) => [
  clipId,
  assetId,
  state,
  problem,
  provenance,
];

async function replaceVideos(db: CatalogDb, runId: string, videos: readonly RunVideo[]) {
  await db.runAsync('DELETE FROM import_run_videos WHERE run=?', [runId]);
  for (const [place, video] of videos.entries()) {
    await db.runAsync(
      'INSERT INTO import_run_videos(run,place,clip,asset,state,problem,provenance) VALUES (?,?,?,?,?,?,?)',
      [runId, place, ...videoColumns(video)],
    );
  }
}

/**
 * For an account that signs out or makes way for another one: nobody is told about its import when it comes back. The
 * videos that came in stay in its library. Works on an archive that is retired already, after its last work and before
 * it closes, whatever the flag says. It never rejects.
 */
export async function dropRuns(archive: Pick<Archive, 'run' | 'catalog'>): Promise<void> {
  try {
    // Refused by now, and only after whatever was asked before is through.
    await archive.run(async () => {}).catch(() => {});
    // The trigger takes the videos of the run along.
    await archive.catalog.db.runAsync('DELETE FROM import_runs', []);
  } catch {
    // The file is closed or locked. Nobody but this account ever opens it.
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

  begin({ id, startedAt, phase, picked, copies, sessionId, preset }: ImportRun) {
    return this.write(async (db) => {
      await db.runAsync('DELETE FROM import_runs', []);
      await db.runAsync(
        'INSERT INTO import_runs(id,startedAt,phase,picked,copies,sessionId,preset) VALUES (?,?,?,?,?,?,?)',
        [id, startedAt, phase, picked, JSON.stringify(copies), sessionId, preset && JSON.stringify(preset)],
      );
    });
  }

  phase({ id, phase, picked, copies }: ImportRun) {
    return this.write(async (db) => {
      await db.runAsync('UPDATE import_runs SET phase=?,picked=?,copies=? WHERE id=?', [
        phase,
        picked,
        JSON.stringify(copies),
        id,
      ]);
    });
  }

  /** All of them, when the picker's answer is known and when a restart changed them. */
  videos({ id, videos }: ImportRun) {
    return this.write((db) => replaceVideos(db, id, videos));
  }

  /** The one that just landed or failed. */
  video(runId: string, place: number, video: RunVideo) {
    return this.write(async (db) => {
      await db.runAsync(
        'UPDATE import_run_videos SET clip=?,asset=?,state=?,problem=?,provenance=? WHERE run=? AND place=?',
        [...videoColumns(video), runId, place],
      );
    });
  }

  /** Null when there is none, or none that this version can read. */
  async read(): Promise<StoredRun | null> {
    const { archive } = this;
    const { db } = archive.catalog;
    try {
      return await archive.run(async () => {
        const row = await db.getFirstAsync<RunRow>(
          'SELECT id,startedAt,phase,picked,copies,sessionId,preset FROM import_runs ORDER BY startedAt DESC LIMIT 1',
          [],
        );
        const phase = row && known(runPhases, row.phase);
        if (!row || !phase) {
          return null;
        }
        const videos = await db.getAllAsync<VideoRow>(
          'SELECT clip,asset,state,problem,provenance FROM import_run_videos WHERE run=? ORDER BY place',
          [row.id],
        );
        const { id, startedAt, picked, sessionId } = row;
        return {
          id,
          startedAt,
          phase,
          picked,
          sessionId,
          copies: readCopies(row.copies),
          preset: readPreset(row.preset),
          videos: videos.map(({ clip, asset, state, problem, provenance }) => ({
            clipId: clip,
            assetId: asset,
            state: known(videoStates, state) ?? 'lost',
            problem: known(problems, problem),
            provenance: known(provenances, provenance),
          })),
        };
      });
    } catch {
      return null;
    }
  }
}
