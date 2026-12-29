import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { videoImportStarted } from '@boardsesh/analytics';
import { isImportWizardOn } from '../../lib/attempts/import-pipeline/flag';
import { importPipeline } from '../../lib/attempts/import-pipeline/pipeline';
import { isWorking, type ImportRun, type PipelineAnswer } from '../../lib/attempts/import-pipeline/state';
import type { AttemptProject } from '../../lib/attempts/types';
import { useArchiveRevision, type Archive } from '../../lib/attempts/use-archive';
import { trackVideoImport } from '../../lib/track-video-import';
import { climbAddResult, isSameClimb, type ClimbAddResult } from './climb-add-result';
import type { ImportWay } from './import-way';
import { hadNoPicker, hadNoRoom, openIntake } from './open-intake';
import { useClimbAddStatus } from './use-climb-add-status';
import type { ImportGateState } from './use-import-gate';
import type { useOneAtATime } from './use-one-at-a-time';

type Options = Pick<ReturnType<typeof useOneAtATime>, 'run' | 'setProblem' | 'setNotice'> & {
  archive: Archive;
  /** Null where there is no single climb to put them on. */
  project: AttemptProject | null;
  gate: Pick<ImportGateState, 'pass'>;
  /** The import from before the pipeline, for when the pipeline can't run. */
  fallback: (way: ImportWay) => void;
  /** Something to see in the list. `everyLog`: not all of it is on the log they came from. */
  onSaved: (shows: { everyLog: boolean }) => void;
};

const noRun = () => null;

/**
 * "Add videos to this climb": the import goes through the pipeline, which carries on when they leave. The videos wait
 * in review with the climb on them, and ask there whether each was an attempt or a send.
 */
export function useClimbAdd(options: Options) {
  const { archive, project, gate, run, setProblem, setNotice, fallback } = options;
  const { t } = useTranslation('video');
  const { t: session } = useTranslation('session');
  const statusOf = useClimbAddStatus();
  const isOn = project !== null && isImportWizardOn();
  const current = useSyncExternalStore(importPipeline.subscribe, isOn ? importPipeline.snapshot : noRun, noRun);
  const mine = current?.preset && project && isSameClimb(current.preset.climb, project) ? current : null;

  /** How many videos of this climb still wait to be sorted. */
  const [waiting, setWaiting] = useState(0);
  const revision = useArchiveRevision();
  useEffect(() => {
    if (!isOn || !project) {
      return undefined;
    }
    let isHere = true;
    void archive
      .reviewClips()
      .then((clips) => {
        if (isHere) {
          setWaiting(clips.filter((clip) => clip.project && isSameClimb(clip.project, project)).length);
        }
      })
      .catch(() => {});
    return () => {
      isHere = false;
    };
  }, [archive, isOn, project, revision]);

  const report = (result: ClimbAddResult) => {
    const { missed, saved, repeats, elsewhere, canMove, copied } = result;
    if (result.isFiledHere) {
      options.onSaved({ everyLog: result.isOnOtherLog });
    }
    if (missed) {
      setProblem(t('attempts.importPartial', { saved, total: saved + missed }));
    }
    const notes = [
      copied > 0 && t('linking.copied', { count: copied }),
      repeats > 0 && t('bulk.arriving.repeats', { count: repeats }),
      elsewhere.length > 0 &&
        t('linking.elsewhere', {
          count: elsewhere.length,
          name: elsewhere[0] || session('detail.unknownClimb'),
        }),
      elsewhere.length > 0 && canMove && t('linking.elsewhereMove', { count: elsewhere.length }),
    ].filter((note) => note !== false);
    if (notes.length) {
      setNotice(notes.join(' '));
    }
  };

  /** The run that this page saw at work, and so tells the end of. Once. */
  const followed = useRef<string | null>(null);
  const isLeftOutByChoice = useRef(false);
  const tell = useRef<(over: ImportRun, climb: AttemptProject) => void>(() => {});
  tell.current = (over, climb) => {
    if (over.phase === 'failed' && !over.videos.length) {
      setProblem(t('attempts.importFailed'));
      return;
    }
    void climbAddResult(archive, climb, over, isLeftOutByChoice.current)
      .then((result) => {
        if (archive.current()) {
          report(result);
        }
      })
      .catch(() => {});
  };
  useEffect(() => {
    if (!mine?.preset) {
      return;
    }
    if (isWorking(mine.phase) || mine.questions.length) {
      followed.current = mine.id;
    } else if (followed.current === mine.id) {
      followed.current = null;
      tell.current(mine, mine.preset.climb);
    }
  }, [mine]);

  const add = () => {
    if (!project) {
      return;
    }
    let fallbackWay: ImportWay | null = null;
    void run(async () => {
      trackVideoImport(videoImportStarted('climb'));
      const way = await gate.pass();
      if (!way || !archive.current()) {
        return;
      }
      // A camera-roll video can be years older than the active board session.
      const climb = project.tickUuid ? project : { ...project, sessionId: null };
      try {
        const outcome = await importPipeline.start(
          // An earlier pick that Android brings back was made for a review, not for this climb.
          (opening) => openIntake({ ...opening, way, recovers: false }),
          { preset: { climb } },
        );
        if (outcome === 'started') {
          isLeftOutByChoice.current = false;
        } else if (outcome === 'busy') {
          setNotice(t('bulk.arriving.busy'));
        } else if (outcome !== 'dismissed') {
          fallbackWay = way;
        }
      } catch (failure) {
        if (await hadNoRoom(failure)) {
          setProblem(t('linked.room'));
        } else if (hadNoPicker(failure)) {
          setProblem(t('bulk.arriving.noPicker'));
        } else {
          throw failure;
        }
      }
    }, t('attempts.importFailed')).then(() => {
      // After `run` let go: the other import takes it again.
      if (fallbackWay) {
        fallback(fallbackWay);
      }
    });
  };

  const answer = (reply: PipelineAnswer) => {
    isLeftOutByChoice.current ||= reply.answer === 'leave';
    void importPipeline.answer(reply).catch(() => setProblem(t('attempts.importFailed')));
  };
  const status = mine ? statusOf(mine, { answer, stop: () => importPipeline.stop() }) : [];

  return { isOn, add, status, waiting: isOn ? waiting : 0 };
}
