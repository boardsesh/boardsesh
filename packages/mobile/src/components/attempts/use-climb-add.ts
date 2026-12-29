import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';
import { videoImportStarted } from '@boardsesh/analytics';
import { announceQueued } from '../../lib/announce-queued';
import { isImportWizardOn } from '../../lib/attempts/import-pipeline/flag';
import { importPipeline } from '../../lib/attempts/import-pipeline/pipeline';
import { isWorking, type ImportRun, type PipelineQuestion } from '../../lib/attempts/import-pipeline/state';
import type { AttemptProject } from '../../lib/attempts/types';
import { useArchiveRevision, type Archive } from '../../lib/attempts/use-archive';
import { trackVideoImport } from '../../lib/track-video-import';
import type { ImportStatusLine } from '../your-videos/ImportStatusLines';
import { openSorting } from '../your-videos/open-sorting';
import { climbAddResult, isSameClimb, type ClimbAddResult } from './climb-add-result';
import type { ImportWay } from './import-way';
import { hadNoPicker, hadNoRoom, openIntake } from './open-intake';
import { useAskRunQuestion } from '../import-wizard/use-run-questions';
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
const nothingWaiting = { mine: new Set<string>(), others: new Set<string>() };

/** What the page still says about a run that is over. */
type Over = { added: readonly string[]; words: string; notes: string };

/**
 * "Add videos to this climb": the import goes through the pipeline, which carries on when they leave. The videos wait
 * in review with the climb on them, and ask there whether each was an attempt or a send.
 */
export function useClimbAdd(options: Options) {
  const { archive, project, gate, run, setProblem, setNotice, fallback } = options;
  const { t } = useTranslation('video');
  const { t: session } = useTranslation('session');
  const statusOf = useClimbAddStatus();
  const askInDialog = useAskRunQuestion();
  const isOn = project !== null && isImportWizardOn();
  const current = useSyncExternalStore(importPipeline.subscribe, isOn ? importPipeline.snapshot : noRun, noRun);
  const mine = current?.preset && project && isSameClimb(current.preset.climb, project) ? current : null;

  /** The videos in review, split into the ones of this climb and the rest. */
  const [inReview, setInReview] = useState(nothingWaiting);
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
          const isMine = clips.map((clip) => !!clip.project && isSameClimb(clip.project, project));
          setInReview({
            mine: new Set(clips.filter((_, at) => isMine[at]).map(({ id }) => id)),
            others: new Set(clips.filter((_, at) => !isMine[at]).map(({ id }) => id)),
          });
        }
      })
      .catch(() => {});
    return () => {
      isHere = false;
    };
  }, [archive, isOn, project, revision]);
  const openWaiting = () => openSorting(archive, undefined, inReview.others);

  const [over, setOver] = useState<Over | null>(null);
  const report = (result: ClimbAddResult) => {
    const { missed, added, repeats, elsewhere, canMove, copied } = result;
    if (result.isFiledHere) {
      options.onSaved({ everyLog: result.isOnOtherLog });
    }
    const wordsFor = () => {
      if (!missed) {
        return added.length ? t('bulk.arriving.added', { count: added.length }) : '';
      }
      return added.length
        ? t('bulk.arriving.addedSome', { added: added.length, count: added.length + missed })
        : t('bulk.arriving.missed', { count: missed });
    };
    const words = wordsFor();
    const notes = [
      copied > 0 && t('linking.copied', { count: copied }),
      repeats > 0 && t('bulk.arriving.repeats', { count: repeats }),
      elsewhere.length > 0 &&
        t('linking.elsewhere', {
          count: elsewhere.length,
          name: elsewhere[0] || session('detail.unknownClimb'),
        }),
      elsewhere.length > 0 && canMove && t('linking.elsewhereMove', { count: elsewhere.length }),
    ]
      .filter((note) => note !== false)
      .join(' ');
    setOver({ added, words, notes });
    // Android reads the line where it stands.
    if (Platform.OS === 'ios' && (words || notes)) {
      announceQueued([words, notes].filter(Boolean).join(' '));
    }
  };

  /** The run that this page saw at work, and so tells the end of. Once. */
  const followed = useRef<string | null>(null);
  const tell = useRef<(over: ImportRun, climb: AttemptProject) => void>(() => {});
  tell.current = (over, climb) => {
    if (over.phase === 'failed' && !over.videos.length) {
      setProblem(t('attempts.importFailed'));
      return;
    }
    void climbAddResult(archive, climb, over)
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
      setOver(null);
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
        if (outcome === 'busy') {
          setNotice(t('bulk.arriving.busy'));
        } else if (outcome !== 'started' && outcome !== 'dismissed') {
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

  const ask = (runId: string, question: PipelineQuestion) =>
    void askInDialog(question)
      .then(async (reply) => {
        // Another run can have taken its place while the dialog was up.
        if (importPipeline.snapshot()?.id === runId) {
          await importPipeline.answer(reply);
        }
      })
      .catch(() => setProblem(t('attempts.importFailed')));

  // Only while there is still a video to say something about.
  const isUnanswered = !!over && over.added.some((id) => inReview.mine.has(id));
  const overLines: ImportStatusLine[] = [];
  if (over?.words && (isUnanswered || !over.added.length)) {
    const action = isUnanswered ? { label: t('bulk.arriving.answer'), onPress: openWaiting } : undefined;
    overLines.push({ text: over.words, action });
  }
  if (over?.notes) {
    overLines.push({ text: over.notes });
  }
  const status = mine ? [...statusOf(mine, { ask, stop: () => importPipeline.stop() }), ...overLines] : overLines;

  return { isOn, add, status, waiting: isOn ? inReview.mine.size : 0, openWaiting };
}
