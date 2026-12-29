import type { TaskRecord } from '@boardsesh/long-tasks';
import { lazy, Suspense, useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useReducedMotion } from 'react-native-reanimated';
import type { VideoNews } from '../video-player/turns';
import type { WatchPlace } from '../video-player/WatchPlayer';
import { ClipPage, type ClipPageHandle } from '../your-videos/ClipPage';
import { useSortingSource } from '../your-videos/use-sorting-source';
import { useTurnParts } from './TurnTools';
import { useTurnCuts } from './use-turn-cuts';
import { useTurnReview, type TurnProps } from './use-turn-review';
import { useTurnTask } from './use-turn-task';

const FindTriesPage = lazy(() => import('./FindTriesPage'));

type Session = ReturnType<typeof useTurnReview>;

/** Splits one recording into tries. The video is on the page of the player, with the buttons for it underneath. */
export function ReviewTurns(props: TurnProps) {
  const { t } = useTranslation('video');
  const { back } = props;
  const session = useTurnReview(props);
  const { t: common } = useTranslation('common');
  // There while the video is read or its clips are added.
  const task = useTurnTask(props, session);
  // A video that is being read always has its task (`useTurnTask`).
  if (session.scanning && task) {
    const stop = () => {
      session.stop();
      back();
    };
    return (
      <Suspense fallback={null}>
        <FindTriesPage {...props} record={task} heading={common('longTasks.findingTries')} onCancel={stop} />
      </Suspense>
    );
  }
  return <TurnEditor {...props} session={session} task={task} />;
}

type TurnEditorProps = TurnProps & { session: Session; task: TaskRecord | null };

function TurnEditor({ archive, clip, focused, back, onReview, session, task }: TurnEditorProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const reduced = useReducedMotion();
  const { progress, suggestions, added, error, openedMs } = session;
  const durationMs = openedMs ?? clip.durationMs;
  const cuts = useTurnCuts({ durationMs, suggestions, added });
  const { hasCuts, kept, loop, pausedAt, openingAt } = cuts;
  const start: WatchPlace =
    pausedAt === undefined
      ? { opening: { at: openingAt, rate: 1, loop }, runs: hasCuts && !reduced }
      : { opening: { at: pausedAt, rate: 1 }, runs: false };
  const page = useRef<ClipPageHandle>(null);
  const [isLoaded, setLoaded] = useState(false);
  const hear = useCallback((news: VideoNews) => {
    if (news === 'loaded' || news === 'lost' || news === 'failed') {
      setLoaded(news === 'loaded');
    }
  }, []);
  const { watchable, notice, ...picture } = useSortingSource(archive, clip, {
    isWanted: focused && !progress,
    kept,
    playbackMs: openedMs,
    splitRetry: error && !hasCuts && !added.size ? 'scan' : 'preview',
  });
  const parts = useTurnParts({
    cuts,
    error,
    hasAdded: added.size > 0,
    hasFailed: session.failed,
    canSplit: isLoaded && !!watchable,
    onSplit: () => {
      const at = page.current?.at();
      if (at !== undefined) {
        cuts.split(at);
      }
    },
    onRetry: session.retry,
    onCopy: () => {
      if (watchable && isLoaded) {
        void session.copy(cuts.chosen);
      }
    },
    onBack: back,
    onReview,
  });
  if (progress && task) {
    return (
      <Suspense fallback={null}>
        <FindTriesPage
          archive={archive}
          clip={clip}
          record={task}
          heading={common('longTasks.addingClips')}
          onCancel={session.stop}
        />
      </Suspense>
    );
  }
  return (
    <ClipPage
      key={cuts.version}
      ref={page}
      page={{ ...picture, ...parts }}
      watchable={watchable}
      notice={notice}
      seconds={kept ? kept.end - kept.start : durationMs / 1000}
      start={start}
      isActive
      isCovered={!focused}
      onNews={hear}
    />
  );
}
