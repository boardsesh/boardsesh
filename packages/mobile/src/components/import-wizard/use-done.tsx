import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { videoImportUndone, type VideoUndoScope } from '@boardsesh/analytics';
import { announceQueued } from '../../lib/announce-queued';
import { countOf, type ImportRun } from '../../lib/attempts/import-pipeline/state';
import { lastImportIds } from '../../lib/attempts/import-wizard/last-import';
import { doneTiles } from '../../lib/attempts/import-wizard/done-rows';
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
import { isWithinReach, oldestAttemptFirst, readProject, type Attempt } from '../../lib/attempts/types';
import { useArchiveRevision, type Archive } from '../../lib/attempts/use-archive';
import { trackVideoImport } from '../../lib/track-video-import';
import { canDrawOnVideo } from '../../lib/video-edit/exporter';
import { useChoose, useConfirm } from '../../providers/dialog-provider';
import { playedFrom } from '../attempts/attempt-view';
import { openAllVideos, openAttempts } from '../attempts/open-attempts';
import { useLogSaved } from '../attempts/use-log-saved';
import { openOwnVideos } from '../video-player/open-video';
import { fixedVideos } from '../video-player/own-videos';
import { openSendsForInstagram } from '../video-post/open-post-video';
import { useRefusalWords } from './use-refusal-words';
import { useRunParts } from './use-run-parts';
import { useSendsToPost } from './use-sends-to-post';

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
  /** No other screen lies over this one. */
  isInFront: boolean;
  /** Something filed is taken back here, all of it or its cut. */
  onTakeBack: () => void;
};

const NO_IDS: readonly string[] = [];
const NO_CLIPS: readonly Attempt[] = [];
type Read = {
  filed: readonly FiledItem[];
  /** All that the import brought in and what was cut out of that, from its journal. Empty while its run is known, which has them. */
  imported: readonly string[];
};
const NOTHING_READ: Read = { filed: [], imported: NO_IDS };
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
  isInFront,
  onTakeBack,
}: Options) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const choose = useChoose();
  const askUndoAll = useAskUndoAll();
  const refusalWords = useRefusalWords();
  const revision = useArchiveRevision();
  const [read, setRead] = useState<Read | null>(null);
  const { filed, imported } = read ?? NOTHING_READ;
  const [isUndoing, setUndoing] = useState(false);
  const isBusy = useRef(false);
  const isRunKnown = run !== null;
  const load = useCallback(async () => {
    const [filedNow, importedNow] = isAboutRun
      ? await Promise.all([
          readFiled().catch(() => []),
          isRunKnown ? NO_IDS : lastImportIds(archive).catch(() => NO_IDS),
        ])
      : [[], NO_IDS];
    if (archive.current()) {
      setRead({ filed: filedNow, imported: importedNow });
    }
  }, [archive, isAboutRun, isRunKnown]);
  useEffect(() => {
    if (isShown) {
      void load();
    }
    // A doubt that comes later changes what was filed, and nothing else.
  }, [isShown, load, revision, run?.filing.needsLook]);

  // Without its run, the journal still has what it brought in.
  const parts = useRunParts(archive, run?.id ?? null);
  const ofImport = run ? parts && [...idsToSort(run), ...parts] : read && imported;
  const { count, clips, covers, isOnePerClimb, isAllPrivate, post } = useSendsToPost({
    archive,
    videoIds: ofImport && [...ofImport, ...settled],
    waiting,
    isShown,
  });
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
  const book = useMemo(() => ({ sends: run?.match?.sends ?? [], since: context.since }), [run, context.since]);
  // Without its run nobody knows which sends the logbook had, so none of those it brought in is offered for the logbook.
  const undated = useMemo(
    () => new Set([...undatedIn(clips), ...(isRunKnown ? NO_IDS : imported)]),
    [clips, isRunKnown, imported],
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
    const { count: undone, refused } = await work().catch((): Undone => ({ count: 0, refused: ['failed'] }));
    trackVideoImport(videoImportUndone({ scope, undone, refused }));
    await load();
    isBusy.current = false;
    setUndoing(false);
    if (undone) {
      // The page shows it. Only a screen reader has to be told.
      announceQueued(scope === 'trim' ? t('wizard.done.untrimmed') : t('wizard.done.undone', { count: undone }));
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
  const tiles = useMemo(() => doneTiles(clips, filed), [clips, filed]);
  /** That one, and then the others. The page stays under the player. */
  const open = (id: string) => {
    const videos = tiles.map(({ clip }) => clip);
    const tapped = videos.find((clip) => clip.id === id);
    // A second quick tap comes while the player is on its way.
    if (tapped && isInFront && archive.current()) {
      const pages = playedFrom(tapped, videos).map((attempt) => ({
        kind: 'attempt' as const,
        attempt,
        seeAttempts: () => openAttempts(readProject(attempt), archive.owner),
      }));
      openOwnVideos({ own: fixedVideos(archive.owner, pages) });
    }
  };

  return {
    /** Only until what the import filed is read. */
    isReading: isAboutRun && run === null && read === null,
    /** How many. Null until that is known. */
    saved: count,
    isAllPrivate,
    /** Each of those videos. */
    tiles,
    open: useStable(open),
    /** One video per climb. */
    toPost: covers.length,
    isOnePerClimb,
    toLog: unlogged.length,
    toShare: reels.length,
    share: () => openSendsForInstagram(archive, reels),
    /** Saved with a cut, for the numbers. */
    trimmed: clips.filter((clip) => trimmedLength(clip) !== null).length,
    /** Were picked and never came in. */
    missed: run ? countOf(run.videos, 'failed', 'lost') : 0,
    /** Null when picking them again is all that helps. */
    retry: retry ?? null,
    isUndoing,
    undo: useStable((id: string) => void undo('one', () => undoOne(id))),
    /** All of the video again. It stays filed. */
    undoTrim: useStable((id: string) => void undo('trim', () => undoTrimOf(id))),
    undoAll: async () => {
      if (!isBusy.current && (await askUndoAll(filed.length))) {
        await undo('all', undoEverything);
      }
    },
    post,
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
