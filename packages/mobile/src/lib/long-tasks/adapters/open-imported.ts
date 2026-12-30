import type { VideoImportSurface } from '@boardsesh/analytics';
import { openAllVideos } from '../../../components/attempts/open-attempts';
import { showReview, type ImportStep } from '../../../components/attempts/open-review';
import { endingScan } from '../../attempts/ending-scan-engine';
import { isImportWizardOn } from '../../attempts/import-pipeline/flag';
import { importPipeline } from '../../attempts/import-pipeline/pipeline';
import { hasFailed, importJob, isImporting } from '../../attempts/import-job-state';
import { currentArchive } from '../../attempts/use-archive';

/**
 * Where the videos of an import are: the review, or Your videos once they are all sorted. A review with nothing in it
 * would open Photos. `step`: where in a pipeline's import, for the screens that have steps. What the last import filed
 * can be taken back for days, also after a restart, so until then its last page is there.
 */
export async function openImported(step?: ImportStep, surface: VideoImportSurface = 'library'): Promise<void> {
  const archive = currentArchive();
  if (!archive) {
    return;
  }
  const hasSteps = step !== undefined && isImportWizardOn();
  const hasLastPage =
    hasSteps && (importPipeline.snapshot() !== null || (await importPipeline.filedForYou()).length > 0);
  if (!archive.current()) {
    return;
  }
  // The import's own last page: what was filed, with Undo, and what to do next.
  if (step === 'done' && hasLastPage) {
    showReview(archive, endingScan.hasReview(), step, surface);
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
    showReview(archive, endingScan.hasReview(), step, surface);
  } else if (hasLastPage) {
    showReview(archive, endingScan.hasReview(), 'done', surface);
  } else {
    openAllVideos(archive.owner);
  }
}
