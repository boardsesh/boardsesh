import type { TaskRecord } from '@boardsesh/long-tasks';
import { lazy, Suspense, useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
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
  // Null with the `long-tasks` flag off: then it is the page from before.
  const task = useTurnTask(props, session);
  if (session.scanning) {
    const stop = () => {
      session.stop();
      back();
    };
    if (task) {
      return (
        <Suspense fallback={null}>
          <FindTriesPage {...props} record={task} heading={common('longTasks.findingTries')} onCancel={stop} />
        </Suspense>
      );
    }
    return <Waiting words={t('turns.finding')} onStop={stop} onBack={back} />;
  }
  return <TurnEditor {...props} session={session} task={task} />;
}

type WaitingProps = {
  words: string;
  onStop: () => void;
  /** Null while it can't be left. */
  onBack: (() => void) | null;
};

/** No video meanwhile: the phone reads the file, or cuts it. */
function Waiting({ words, onStop, onBack }: WaitingProps) {
  const { t } = useTranslation('video');
  const { top, bottom } = useSafeAreaInsets();
  return (
    <View style={[styles.waiting, { paddingTop: top, paddingBottom: bottom }]}>
      <SheetTopBar
        title={t('turns.find')}
        leading={{
          kind: 'back',
          accessibilityLabel: t('turns.back'),
          onPress: onBack ?? onStop,
          disabled: onBack === null,
        }}
      />
      <View style={styles.wait}>
        <ActivityIndicator color={colors.accent} />
        <Text color={colors.label} accessibilityLiveRegion="polite">
          {words}
        </Text>
        <Button variant="tonal" title={t('turns.stop')} onPress={onStop} />
      </View>
    </View>
  );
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
  if (progress) {
    return <Waiting words={t('turns.copying', progress)} onStop={session.stop} onBack={null} />;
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

const styles = StyleSheet.create({
  waiting: { flex: 1 },
  wait: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing[4], padding: spacing[4] },
});
