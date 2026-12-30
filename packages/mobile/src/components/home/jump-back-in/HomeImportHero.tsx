import { lazy, memo, Suspense } from 'react';
import { isCardHidden } from '../../../lib/attempts/hidden-import-card';
import { isImportWizardOn } from '../../../lib/attempts/import-pipeline/flag';
import { isImporting, useImportJob } from '../../../lib/attempts/import-job-state';
import { useArchive, type Archive } from '../../../lib/attempts/use-archive';
import type { ReviewClip } from '../../../lib/attempts/review';
import { isLongTasksOn } from '../../../lib/long-tasks/long-tasks-flag';
import { useReviewSummary } from '../../attempts/open-review';
import { useHiddenImport, useImportRun, useIsResumeSettled } from '../../attempts/use-import-run';
import { useWaitingClips } from '../../attempts/use-waiting-clips';
import { HomeImportHeroView } from './HomeImportHeroView';
import { hideImportOnHome, openWaitingFromHome } from './open-import-from-home';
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
  // Another account's card starts from nothing.
  return isImportWizardOn() ? (
    <PipelineHero key={archive.key} archive={archive} />
  ) : (
    <ReviewHero key={archive.key} archive={archive} />
  );
});

function PipelineHero({ archive }: { archive: Archive }) {
  const run = useImportRun();
  const isSettled = useIsResumeSettled();
  const hidden = useHiddenImport(archive.key);
  if (!isSettled) {
    // The last launch can have left an import, which says more than a count of what waits.
    return null;
  }
  // Nothing is picked while the picker is open.
  if (!run?.picked) {
    return <ReviewHero archive={archive} />;
  }
  return isCardHidden(hidden, run.id) ? null : (
    <Suspense fallback={null}>
      <HomeRunHero key={run.id} archive={archive} run={run} />
    </Suspense>
  );
}

/**
 * Without a run there are only videos that wait in review: with the flag off, or when the last import was over before the
 * app started. While others come in, "Running now" has them, and where that is off this card stays.
 */
function ReviewHero({ archive }: { archive: Archive }) {
  const { count } = useReviewSummary(archive);
  const isComingIn = isImporting(useImportJob(archive));
  const isHidden = isCardHidden(useHiddenImport(archive.key), null) || (isComingIn && isLongTasksOn());
  return count > 0 && !isHidden ? <WaitingHero archive={archive} count={count} /> : null;
}

const NO_CLIPS: readonly ReviewClip[] = [];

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
      onOpen={openWaitingFromHome}
      onHide={() => hideImportOnHome(archive, null)}
    />
  );
}
