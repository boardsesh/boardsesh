import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { videoImportUndone, type VideoUndoScope } from '@boardsesh/analytics';
import { announceQueued } from '../../lib/announce-queued';
import { countOf, type ImportRun } from '../../lib/attempts/import-pipeline/state';
import { copiesMade, savedIds } from '../../lib/attempts/import-wizard/done-rows';
import {
  readFiled,
  undoEverything,
  undoOne,
  undoTrimOf,
  type FiledItem,
  type Undone,
} from '../../lib/attempts/import-wizard/filed-videos';
import { idsToSort } from '../../lib/attempts/import-wizard/run-items';
import { runTaskId } from '../../lib/long-tasks/adapters/import-run-record';
import { useTaskActions } from '../../lib/long-tasks/hooks';
import type { CheckContext } from '../../lib/attempts/check-questions/types';
import type { ReviewClip } from '../../lib/attempts/review';
import type { ReviewSession } from '../../lib/attempts/review-session';
import { trimmedLength } from '../../lib/attempts/trim-to-file';
import { isWithinReach, oldestAttemptFirst, type Attempt } from '../../lib/attempts/types';
import { useArchiveRevision, type Archive } from '../../lib/attempts/use-archive';
import { trackVideoImport } from '../../lib/track-video-import';
import { canDrawOnVideo } from '../../lib/video-edit/exporter';
import { sendSlot } from '../../lib/video-post/posted-sends';
import { eligibleSend } from '../../lib/video-post/send-batch';
import { useChoose, useConfirm } from '../../providers/dialog-provider';
import { openAllVideos } from '../attempts/open-attempts';
import { useLogSaved } from '../attempts/use-log-saved';
import { useSavedClips } from '../attempts/use-saved-clips';
import { openPostSends, openSendsForInstagram } from '../video-post/open-post-video';
import { useCanPostSaved } from '../video-post/use-can-post-saved';
import { useRefusalWords } from './use-refusal-words';

type Options = {
  archive: Archive;
  /** Null for videos of earlier imports, and once the app was closed after everything of an import was done. */
  run: ImportRun | null;
  /** This is about the last import, whether its run is still known or not. */
  isAboutRun: boolean;
  waiting: readonly ReviewClip[];
  /** Answered in this visit, also of an earlier import. */
  settled: readonly string[];
  context: Pick<CheckContext, 'since'>;
  session?: ReviewSession;
  isShown: boolean;
  /** Something filed is taken back here, all of it or its cut. */
  onTakeBack: () => void;
};

const NO_IDS: readonly string[] = [];
const NO_CLIPS: readonly Attempt[] = [];
const NO_FILED: readonly FiledItem[] = [];
/** On the video of an attempt a missing filming time is a flag. */
const undatedIn = (clips: readonly Attempt[]) => new Set(clips.filter(({ undated }) => undated).map(({ id }) => id));

/** Asks before every video goes back. One at a time needs no question: the row says what it does. */
export function useAskUndoAll() {
  const { t } = useTranslation('video');
  const confirm = useConfirm();
  return useCallback(
    (count: number) =>
      confirm({
        title: t('wizard.done.undoAsk', { count }),
        confirmLabel: t('wizard.done.undoAll'),
        cancelLabel: t('wizard.done.undoKeep'),
      }),
    [confirm, t],
  );
}

/** What came of an import, and what there is to do with it next. */
export function useDone({
  archive,
  run,
  isAboutRun,
  waiting,
  settled,
  context,
  session,
  isShown,
  onTakeBack,
}: Options) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const choose = useChoose();
  const askUndoAll = useAskUndoAll();
  const refusalWords = useRefusalWords();
  const revision = useArchiveRevision();
  const [read, setRead] = useState<readonly FiledItem[] | null>(null);
  const filed = read ?? NO_FILED;
  const [isUndoing, setUndoing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const isBusy = useRef(false);
  const load = useCallback(async () => {
    const found = isAboutRun ? await readFiled().catch(() => []) : [];
    if (archive.current()) {
      setRead(found);
    }
  }, [archive, isAboutRun]);
  useEffect(() => {
    if (isShown) {
      void load();
    }
    // A doubt that comes later changes what was filed, and nothing else.
  }, [isShown, load, revision, run?.filing.needsLook]);

  // As text, so that a run that only got further doesn't read the library again.
  // Without its run, what it filed is written down all the same.
  const ofImport = run ? idsToSort(run) : filed.map(({ id }) => id);
  const idsText = JSON.stringify(savedIds([...ofImport, ...settled], waiting));
  const ids = useMemo(() => JSON.parse(idsText) as string[], [idsText]);
  const clips = useSavedClips(archive, isShown ? ids : NO_IDS) ?? NO_CLIPS;
  const canPost = useCanPostSaved(archive);
  const sends = useMemo(() => (canPost ? clips.filter(eligibleSend) : NO_CLIPS), [canPost, clips]);
  // Not about posting on Boardsesh: a reel is made on the phone, so anybody can, where the phone can draw on a video.
  const reels = useMemo(
    () =>
      canDrawOnVideo()
        ? clips
            .filter((clip) => clip.outcome === 'send' && isWithinReach(clip, !!archive.sync?.enabled))
            .sort(oldestAttemptFirst)
        : NO_CLIPS,
    [archive, clips],
  );
  const covers = useMemo(() => [...new Map(sends.map((clip) => [sendSlot(clip), clip])).values()], [sends]);
  const book = useMemo(() => ({ sends: run?.match?.sends ?? [], since: context.since }), [run, context.since]);
  // Without its run nobody knows which sends the logbook had, so none of those it filed is offered for the logbook.
  const undated = useMemo(
    () => new Set([...undatedIn(clips), ...(run ? NO_IDS : filed.map(({ id }) => id))]),
    [clips, run, filed],
  );
  const { piles, waiting: beingLogged, log, sheet } = useLogSaved({ archive, clips, undated, book, session });
  const unlogged = piles.filter(({ unloggedAt, key }) => unloggedAt !== null && !beingLogged.has(key));

  const undo = async (scope: VideoUndoScope, work: () => Promise<Undone>) => {
    if (isBusy.current) {
      return;
    }
    isBusy.current = true;
    onTakeBack();
    setUndoing(true);
    setNotice(null);
    const { count, refused } = await work().catch((): Undone => ({ count: 0, refused: ['failed'] }));
    trackVideoImport(videoImportUndone({ scope, undone: count, refused }));
    await load();
    isBusy.current = false;
    setUndoing(false);
    if (count) {
      const words = scope === 'trim' ? t('wizard.done.untrimmed') : t('wizard.done.undone', { count });
      setNotice(words);
      announceQueued(words);
    }
    if (refused.length) {
      await choose<'ok'>({
        title: t('wizard.refused.title', { count: refused.length }),
        message: [...new Set(refused)].map(refusalWords).join('\n'),
        options: [{ value: 'ok', label: common('actions.ok'), cancel: true }],
        cancelValue: 'ok',
      });
    }
  };

  const { retry } = useTaskActions(run ? runTaskId(run) : '');
  const filedText = JSON.stringify(filed.map(({ id }) => id));
  const filedIds = useMemo(() => JSON.parse(filedText) as string[], [filedText]);
  const filedClips = useSavedClips(archive, isShown ? filedIds : NO_IDS) ?? NO_CLIPS;
  const pictures = useMemo(() => new Map(filedClips.map((clip) => [clip.id, clip])), [filedClips]);

  return {
    /** Only until what the import filed is read. */
    isReading: isAboutRun && run === null && read === null,
    saved: ids.length,
    filed,
    /** The videos of `filed`, for their picture and time. */
    pictures,
    covers,
    /** One video per climb. */
    toPost: covers.length,
    toLog: unlogged.length,
    toShare: reels.length,
    share: () => openSendsForInstagram(archive, reels),
    /** Saved with a cut, for the numbers. */
    trimmed: clips.filter((clip) => trimmedLength(clip) !== null).length,
    /** Were picked and never came in. */
    missed: run ? countOf(run.videos, 'failed', 'lost') : 0,
    /** Null when picking them again is all that helps. */
    retry: retry ?? null,
    takingSpace: run ? copiesMade(run.copies) : 0,
    isUndoing,
    notice,
    undo: useStable((id: string) => void undo('one', () => undoOne(id))),
    /** All of the video again. It stays filed. */
    undoTrim: useStable((id: string) => void undo('trim', () => undoTrimOf(id))),
    undoAll: async () => {
      if (!isBusy.current && (await askUndoAll(filed.length))) {
        await undo('all', undoEverything);
      }
    },
    post: () => {
      if (archive.current()) {
        openPostSends(archive, sends, 'saved');
      }
    },
    log: () => {
      const [next] = unlogged;
      if (next?.unloggedAt != null) {
        log(next, next.unloggedAt);
      }
    },
    seeAll: () => openAllVideos(archive.owner),
    /** The log sheet, while it is open. */
    sheet,
  };
}

/** The same function for as long as the screen is there, so a row of a list never draws again because of it. */
function useStable<Args extends unknown[]>(latest: (...args: Args) => void) {
  const held = useRef(latest);
  held.current = latest;
  return useCallback((...args: Args) => held.current(...args), []);
}
