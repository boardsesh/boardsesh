import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { announceQueued } from '../../lib/announce-queued';
import { isWithinReach, readProject, type Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import type { CloudProgress } from '../attempts/FromCloud';
import { useAttemptLog } from '../attempts/use-attempt-log';
import { useMoveAttempts } from '../attempts/use-move-attempts';
import { useOneAtATime } from '../attempts/use-one-at-a-time';
import { useCompareTriesOn } from '../video-compare/use-compare-tries-on';
import { useClimbVideoAccess } from '../video-post/use-climb-video-access';
import { selectionActions, type SelectionAction } from '../your-videos/selection-actions';
import { useCompareSelected } from '../your-videos/use-compare-selected';
import { useHasOtherAttempts } from '../your-videos/use-has-other-attempts';
import { useSelectionWork } from '../your-videos/use-selection-menu';
import { useOneAfterAnother } from './VideoPage';
import type { StageNotice } from './WatchStage';

type Options = {
  isActive: boolean;
  /** No other page has a player. */
  isAlone: boolean;
  isPosted: boolean;
  /** To Instagram. Null in a build that can't draw on a video. */
  share: (() => void) | null;
  /** Makes it a send, or an attempt again, while it plays on. */
  mark: () => void;
  tell: (words: string) => Promise<void>;
  /** From their yes on. */
  onRemoved: () => void;
};

export type AttemptActions = {
  /** Null on a phone that can't, and with nothing to put next to it. */
  compare: (() => void) | null;
  offered: SelectionAction[];
  work: Record<SelectionAction, () => void>;
  /** Something is being done with the video, and it plays on after that if it did before. */
  isWorking: boolean;
  /** A sheet or a page of these is up, or on its way. */
  isOpen: boolean;
  /** A copy on its way out of iCloud. */
  copying: CloudProgress | null;
  /** What the stage says instead of the usual. */
  notice: StageNotice | null;
  /** In place of the player. */
  page: ReactNode;
  sheets: ReactNode;
};

const nothing = () => {};

/**
 * What Your videos can do with one video, from its page in the player, with the same questions and the same words.
 * Everything here is about the video whose page it is, one thing at a time.
 */
export function useAttemptActions(
  archive: Archive,
  attempt: Attempt,
  { isActive, isAlone, isPosted, share, mark, tell, onRemoved }: Options,
): AttemptActions {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { run, begin, busy, problem, setProblem } = useOneAtATime(archive);
  const selected = useMemo(() => [attempt], [attempt]);
  // The sheet has the log that it is on now. None of them is the one they came from.
  const project = useMemo(() => ({ ...readProject(attempt), tickUuid: null, sessionId: null }), [attempt]);

  // The name of the climb changes in sight. Whoever can't see that hears it.
  const move = useMoveAttempts({ archive, run, busy, onMoved: announceQueued });
  const log = useAttemptLog({ archive, project, selected, run, busy, problem, onDone: nothing });
  const compare = useCompareSelected({ archive, run, begin, done: nothing });
  // Both have pictures out of the videos, which takes a player for each.
  const mayMove = useOneAfterAnother(move.isOpen ? 'move' : null, isAlone) !== null;
  const mayAsk = useOneAfterAnother(compare.isAsking ? 'compare' : null, isAlone) !== null;

  const isSyncing = archive.sync?.enabled === true;
  const canCompare = useCompareTriesOn() === true && isWithinReach(attempt, isSyncing);
  const { canWatch } = useClimbVideoAccess();
  // Whether there is any beta takes a question to the server, and nobody tapped anything yet.
  const hasOthers = useHasOtherAttempts(archive, attempt, canCompare && isActive && !canWatch);

  const [copying, setCopying] = useState<CloudProgress | null>(null);
  const work = useSelectionWork({
    archive,
    selected,
    run,
    begin,
    tell: setCopying,
    done: nothing,
    onRemoved,
    compare,
    onChangeLog: log.open,
    onChangeClimb: () => move.start(selected),
  });

  // The app's own messages are under this page on iOS, so it is a question with only an OK. Not over a sheet, and not
  // once more after a sheet that said it itself.
  const wasSaid = useRef(false);
  useEffect(() => {
    if (!problem) {
      wasSaid.current = false;
    } else if (log.hasProblem) {
      wasSaid.current = true;
    } else if (!log.isOpen) {
      if (!wasSaid.current) {
        void tell(problem);
      }
      setProblem(undefined);
    }
  }, [problem, log.hasProblem, log.isOpen, tell, setProblem]);

  const resolveNotice = (): StageNotice | null => {
    if (log.isWaiting) {
      return 'loading';
    }
    return (
      compare.getting && {
        words: t('player.getting'),
        tryAgain: compare.getting.stop,
        action: common('actions.cancel'),
      }
    );
  };
  return {
    compare: canCompare && (canWatch || hasOthers) ? () => compare.other(attempt, canWatch) : null,
    offered: selectionActions(selected, {
      // The player has one row for both kinds, and asks after the tap.
      canCompare: false,
      canWatch,
      canDraw: share !== null,
      isSyncing,
      isPosted: () => isPosted,
    }),
    work: { ...work, shareInstagram: share ?? nothing, markSend: mark, markAttempt: mark },
    isWorking: busy || compare.getting !== null,
    isOpen: log.isOpen || move.isOpen || compare.isAsking,
    copying,
    notice: resolveNotice(),
    page: mayMove ? move.page : null,
    sheets: (
      <>
        {log.sheet}
        {mayAsk ? compare.sheet : null}
      </>
    ),
  };
}
