import { hiddenImportCard } from './hidden-import-card';
import { importJob, subscribeImport } from './import-job-state';
import { importPipeline } from './import-pipeline/pipeline';
import type { Archive } from './use-archive';

/** The next import brings the card on Home back, wherever it was started and also when Home is never opened for it. */
export function followNewImports(archive: Archive): () => void {
  const lookAtRun = () => {
    const run = importPipeline.snapshot();
    // Nothing is picked while the picker is open, and they can still back out of it.
    if (run?.picked && hiddenImportCard.of(archive.key)?.runId !== run.id) {
      hiddenImportCard.show(archive.key);
    }
  };
  let before = importJob();
  const lookAtJob = () => {
    const job = importJob();
    // Try again goes from `done` to `importing`, and is about the same videos.
    const isNew = job?.phase === 'importing' && before?.phase !== 'importing' && before?.phase !== 'done';
    before = job;
    // The copies of a run are a part of that run.
    if (isNew && !job.owner && job.archive === archive) {
      hiddenImportCard.show(archive.key);
    }
  };
  const leaves = [importPipeline.subscribe(lookAtRun), subscribeImport(lookAtJob)];
  lookAtRun();
  return () => leaves.forEach((leave) => leave());
}
