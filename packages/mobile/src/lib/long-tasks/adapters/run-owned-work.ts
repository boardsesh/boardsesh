// Which work belongs to the import that is running (`attempts/import-pipeline/`). That import has one row for
// everything it does (`import-run.ts`), so the rows for its files, its downloads and its check stay away. Nobody
// publishes a run with the `video-import-wizard` flag off, and then nothing here holds anything back.

import type { ImportJob } from '../../attempts/import-job-state';
import { idsOf, type ImportRun } from '../../attempts/import-pipeline/state';
import type { EndingScanRun } from '../../attempts/ending-scan-engine';
import { isAtWork, isChecking } from './import-run-phases';

const NOTHING: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
let published: ImportRun | null = null;
let ownedScanId: string | null = null;

/** From `import-run.ts`, before anybody else reads what the run does now. */
export function publishRun(run: ImportRun | null): void {
  if (run !== published) {
    published = run;
    listeners.forEach((listener) => listener());
  }
}
export function subscribeOwned(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The job, unless a run started it. An open picker counts for both: what failed before comes back without a pick. */
export const jobOfReview = (job: ImportJob | null): ImportJob | null =>
  job?.owner && job.phase !== 'choosing' ? null : job;

/**
 * The videos whose downloads the run speaks for. Once it is through, or only waits for a climb, what is still on its way
 * from iCloud is the queue's own again: no other row would say so.
 */
export const downloadsOfRun = (): ReadonlySet<string> =>
  published && (isAtWork(published) || published.phase === 'waiting')
    ? new Set(idsOf(published.videos, 'landed'))
    : NOTHING;

/**
 * Whether the check of how videos end is a step of the run. It stays that run's after both are over, or its row would
 * turn up at the end. A check that the climber goes on with later has its own row. One that quietly reads what the run
 * filed already has none, also after a restart.
 */
export function isScanOfRun({ id, status, isQuiet }: Pick<EndingScanRun, 'id' | 'status' | 'isQuiet'>): boolean {
  if (isQuiet) {
    return true;
  }
  if (published && isChecking(published)) {
    ownedScanId = id;
  }
  const isOver = status === 'done' || status === 'stopped';
  return id === ownedScanId && (isOver || (published !== null && (isAtWork(published) || isChecking(published))));
}
