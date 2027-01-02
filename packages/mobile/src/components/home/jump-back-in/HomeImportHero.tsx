import { lazy, memo, Suspense } from 'react';
import { isCardHidden } from '../../../lib/attempts/hidden-import-card';
import { isImporting, useImportJob } from '../../../lib/attempts/import-job-state';
import { useArchive, type Archive } from '../../../lib/attempts/use-archive';
import type { ReviewClip } from '../../../lib/attempts/review';
import { isLongTasksOn } from '../../../lib/long-tasks/long-tasks-flag';
import { useReviewSummary } from '../../attempts/open-review';
import { useHiddenImport, useImportRun, useIsResumeSettled, useReadyImport } from '../../attempts/use-import-run';
import { useWaitingClips } from '../../attempts/use-waiting-clips';
import { HomeImportHeroView } from './HomeImportHeroView';
import { hideImportOnHome, openWaitingFromHome } from './open-import-from-home';
import { useHeroStills } from './use-hero-stills';

// Only loaded once there is an import.
const HomeRunHero = lazy(async () => ({
  default: (await import('../../import-wizard/HomeRunHero')).HomeRunHero,
}));

const DoneHero = lazy(async () => ({
  default: (await import('../../import-wizard/HomeRunHero')).DoneHero,
}));

/** The way back into a video import, under Climb and Session. Nothing without one. */
export const HomeImportHero = memo(function HomeImportHero() {
  const archive = useArchive();
  if (!archive) {
    return null;
  }
  // Another account's card starts from nothing.
  return <ArchiveHero key={archive.key} archive={archive} />;
});

function ArchiveHero({ archive }: { archive: Archive }) {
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

/** Anything still in review takes priority over the sends of a finished import. */
function ReviewHero({ archive }: { archive: Archive }) {
  const { count, isKnown } = useReviewSummary(archive);
  const ready = useReadyImport();
  const isComingIn = isImporting(useImportJob(archive));
  const isHidden = isCardHidden(useHiddenImport(archive.key), null) || (isComingIn && isLongTasksOn());
  if (isHidden) {
    return null;
  }
  if (count > 0) {
    return <WaitingHero archive={archive} count={count} />;
  }
  return ready && isKnown && !isComingIn ? (
    <Suspense fallback={null}>
      <DoneHero
        key={ready.id}
        archive={archive}
        imported={ready}
        waiting={NO_CLIPS}
        isRestored
        onHide={() => hideImportOnHome(archive, ready.id)}
      />
    </Suspense>
  ) : null;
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
