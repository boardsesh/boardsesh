import { openAllVideos } from '../../../components/attempts/open-attempts';
import { showReview, type ImportStep } from '../../../components/attempts/open-review';
import { endingScan } from '../../attempts/ending-scan-engine';
import { isImportWizardOn } from '../../attempts/import-pipeline/flag';
import { importPipeline } from '../../attempts/import-pipeline/pipeline';
import { hasFailed, importJob, isImporting } from '../../attempts/import-job-state';
import { currentArchive } from '../../attempts/use-archive';

/**
 * Where the videos of an import are: the review, or Your videos once they are all sorted. A review with nothing in it
 * would open Photos. `step`: where in a pipeline's import, for the screens that have steps.
 */
export async function openImported(step?: ImportStep): Promise<void> {
  const archive = currentArchive();
  if (!archive) {
    return;
  }
  // The import's own last page: what was filed, with Undo, and what to do next.
  if (step === 'done' && isImportWizardOn() && importPipeline.snapshot()) {
    showReview(archive, endingScan.hasReview(), step);
    return;
  }
  const job = importJob();
  const isWaiting =
    isImporting(job) ||
    hasFailed(job) ||
    (await archive.reviewSummary().then(
      ({ count }) => count > 0,
      () => false,
    ));
  if (!archive.current()) {
    return;
  }
  if (isWaiting) {
    showReview(archive, endingScan.hasReview(), step);
  } else {
    openAllVideos(archive.owner);
  }
}
