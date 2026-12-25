import { lazy, Suspense, useCallback, useMemo, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useTell } from '../../hooks/use-tell';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { useConnectivity } from '../../lib/connectivity/use-connectivity';
import { useAuth } from '../../providers/auth-provider';
import { useBlockClimber } from '../user-blocks/use-block-climber';
import { useClimberReportWords } from '../user-reports/use-climber-report-words';
import { useReportClimber } from '../user-reports/use-report-climber';
import { useVideoRules } from '../video-post/use-video-rules';
import type { VideoToWatch } from './open-video';
import { useReportVideo } from './use-report-video';
import { useTakeOffWall } from './use-take-off-wall';
import { useTakenDown } from './use-taken-down';

const ReportVideoSheet = lazy(() => import('./ReportVideoSheet'));
const TakenDownSheet = lazy(() => import('./TakenDownSheet'));

type VideoTrustOptions = Pick<VideoToWatch, 'board' | 'whyFirst' | 'review'> & {
  video: ShownVideo;
  generation: number;
  /** The one in front of them. */
  isActive: boolean;
  canReport: boolean;
  /** Both are for its own climber, from the page that says why it was taken down. */
  save: (() => void) | null;
  remove: () => void;
  onClose: () => void;
};

/**
 * Everything about a video that is about being fine with it: Report, for the video and for its climber,
 * Block and Take off my wall on somebody else's, and on their own why it was taken down, and the rules.
 * `sheets` has to be rendered by whoever calls this.
 */
export function useVideoTrust({
  video,
  board,
  whyFirst = false,
  review,
  generation,
  isActive,
  canReport,
  save,
  remove,
  onClose,
}: VideoTrustOptions) {
  const { t } = useTranslation('video');
  const { t: settings } = useTranslation('settings');
  const { effectiveOffline } = useConnectivity();
  const tell = useTell();
  const { climber, climb, isMine } = video;
  // The server takes no report and no block from somebody who is signed out, and they can watch.
  const { isAuthenticated } = useAuth();
  const theirs = isAuthenticated && !isMine && review === undefined ? climber : null;

  const isInFront = useRef(isActive);
  isInFront.current = isActive;
  /** A report can land after they swiped on, and the video they are watching by then has nothing to do with it. */
  const closeAfterReport = useCallback(() => {
    if (isInFront.current) {
      onClose();
    }
  }, [onClose]);
  const report = useReportVideo(video, generation, closeAfterReport);
  // It hides nothing, so only a block that went with it closes the page.
  const climberReport = useReportClimber(closeAfterReport);
  const wall = useTakeOffWall(video, review ? undefined : board, generation, onClose);
  const rules = useVideoRules();
  const why = useTakenDown(video, generation, whyFirst);

  const { words, askToBlock, isWorking: isBlocking } = useBlockClimber(theirs);
  const block = useCallback(async () => {
    if (await askToBlock()) {
      // The page goes first. What it says next is true everywhere.
      onClose();
      await tell(words.done);
    }
  }, [askToBlock, onClose, tell, words]);

  const { action: reportWords } = useClimberReportWords();
  const { open: openClimberReport } = climberReport;

  const { ask: askRules } = rules;
  const seeRules = useCallback(() => askRules(() => {}), [askRules]);
  const { leaveFor } = why;
  const sheets: ReactNode = (
    <>
      {report.isOpen ? (
        <Suspense fallback={null}>
          <ReportVideoSheet
            climbName={climb.name ?? t('card.climb')}
            climberName={climber?.displayName?.trim() || null}
            state={report.state}
            isOffline={effectiveOffline}
            onSend={report.send}
            onBlockAgain={report.blockAgain}
            onClose={report.close}
          />
        </Suspense>
      ) : null}
      {climberReport.sheet}
      {why.takenDown ? (
        <Suspense fallback={null}>
          <TakenDownSheet
            takenDown={why.takenDown}
            visible={why.isOpen}
            isOffline={effectiveOffline}
            isAsking={why.isAsking}
            trouble={why.trouble}
            onSave={save && (() => leaveFor(save))}
            onAsk={why.ask}
            onDelete={() => leaveFor(remove)}
            onClose={why.close}
            onFullyDismissed={why.onFullyDismissed}
          />
        </Suspense>
      ) : null}
      {rules.sheet}
    </>
  );
  const working = () => {
    if (isBlocking) {
      return settings('block.working');
    }
    return wall.isWorking ? t('wall.working') : null;
  };
  return {
    report: theirs && canReport ? report.open : null,
    reportClimber: useMemo(
      () => theirs && { label: reportWords(theirs.displayName), run: () => openClimberReport(theirs) },
      [theirs, reportWords, openClimberReport],
    ),
    block: useMemo(() => theirs && { label: words.block, run: () => void block() }, [theirs, words.block, block]),
    takeOffWall: wall.run,
    seeWhy: why.open,
    seeRules,
    /** What to say while it takes the whole page. */
    working: working(),
    /** Out of their sight: from the moment they report it, or once they blocked its climber. */
    isHidden: report.isHidden || climberReport.hasBlocked,
    isCovered: report.isOpen || climberReport.isOpen || why.isOpen || rules.isOpen,
    sheets,
  };
}
