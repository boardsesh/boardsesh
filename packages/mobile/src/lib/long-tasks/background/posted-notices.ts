import { liveNotice, type PostedNotice } from '../../video-post/background-card';
import type { PostingRun } from '../../video-post/posting-now';

/**
 * Says once per run how it ended: one didn't go up, or else what went up. The same as `video-post/background-work.ts`
 * does with the `long-tasks` flag off, which goes with the flag.
 */
export function followPostedRuns(posting: PostingRun, tell: (notice: PostedNotice) => void): () => void {
  let wasOnTheirWay = (posting.now()?.onTheirWay ?? 0) > 0;
  let failedBefore = posting.now()?.failed ?? 0;
  let endedWithFailure = false;
  const leave = [
    posting.subscribe(() => {
      const { onTheirWay = 0, failed = 0 } = posting.now() ?? {};
      const isOnTheirWay = onTheirWay > 0;
      if (isOnTheirWay && !wasOnTheirWay) {
        failedBefore = failed;
        endedWithFailure = false;
      } else if (!isOnTheirWay && wasOnTheirWay) {
        endedWithFailure = failed > failedBefore;
        if (endedWithFailure) {
          tell({ kind: 'failed' });
        }
      }
      wasOnTheirWay = isOnTheirWay;
    }),
    // After the line about the run: it says first whether something failed.
    posting.onDone((up) => {
      if (!endedWithFailure && up.length > 0) {
        tell(liveNotice(up));
      }
    }),
  ];
  return () => leave.forEach((stopHearing) => stopHearing());
}
