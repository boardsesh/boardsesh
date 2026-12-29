import { openAllVideos } from '../../../components/attempts/open-attempts';
import { showReview } from '../../../components/attempts/open-review';
import { endingScan } from '../../attempts/ending-scan-engine';
import { hasFailed, importJob, isImporting } from '../../attempts/import-job-state';
import { currentArchive } from '../../attempts/use-archive';

/**
 * Where the videos of an import are: the review, or Your videos once they are all sorted. A review with nothing in it
 * would open Photos.
 */
export async function openImported(): Promise<void> {
  const archive = currentArchive();
  if (!archive) {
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
    showReview(archive, endingScan.hasReview());
  } else {
    openAllVideos(archive.owner);
  }
}
