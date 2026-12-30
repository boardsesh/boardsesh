import { lazy, memo, Suspense } from 'react';
import { isImportWizardOn } from '../../../lib/attempts/import-pipeline/flag';
import { isImporting, useImportJob } from '../../../lib/attempts/import-job-state';
import { useArchive, type Archive } from '../../../lib/attempts/use-archive';
import type { ReviewClip } from '../../../lib/attempts/review';
import { useReviewSummary } from '../../attempts/open-review';
import { useImportRun } from '../../attempts/use-import-run';
import { useWaitingClips } from '../../attempts/use-waiting-clips';
import { HomeImportHeroView } from './HomeImportHeroView';
import { openImportFromHome } from './open-import-from-home';
import { useHeroStills } from './use-hero-stills';

// Behind `video-import-wizard`, and only once there is an import: with the flag off none of it is loaded.
const HomeRunHero = lazy(async () => ({
  default: (await import('../../import-wizard/HomeRunHero')).HomeRunHero,
}));

/** The way back into a video import, under the board card. Nothing without one. */
export const HomeImportHero = memo(function HomeImportHero() {
  const archive = useArchive();
  if (!archive) {
    return null;
  }
  return isImportWizardOn() ? <PipelineHero archive={archive} /> : <ReviewHero archive={archive} />;
});

function PipelineHero({ archive }: { archive: Archive }) {
  const run = useImportRun();
  // Nothing is picked while the picker is open.
  return run?.picked ? (
    <Suspense fallback={null}>
      <HomeRunHero archive={archive} run={run} />
    </Suspense>
  ) : null;
}

/** With the flag off there is no run, only videos that wait in review. While they come in, "Running now" has them. */
function ReviewHero({ archive }: { archive: Archive }) {
  const { count } = useReviewSummary(archive);
  const isComingIn = isImporting(useImportJob(archive));
  return count > 0 && !isComingIn ? <WaitingHero archive={archive} count={count} /> : null;
}

const NO_CLIPS: readonly ReviewClip[] = [];
const openCheck = () => openImportFromHome('check');

function WaitingHero({ archive, count }: { archive: Archive; count: number }) {
  const clips = useWaitingClips(archive).clips ?? NO_CLIPS;
  const stills = useHeroStills(
    archive,
    clips,
    clips.map(({ id }) => id),
  );
  return (
    <HomeImportHeroView
      state={{ kind: 'look', count, filed: 0, status: null, progress: null }}
      stills={stills}
      onOpen={openCheck}
    />
  );
}
