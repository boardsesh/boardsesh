import { useEffect, type ComponentProps, type ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, View, type AccessibilityActionEvent } from 'react-native';
import { Image, type ImageProps } from 'expo-image';
import { useTranslation } from 'react-i18next';
import { GestureDetector } from 'react-native-gesture-handler';
import { PostHogMaskView } from 'posthog-react-native';
import Animated from 'react-native-reanimated';
import { announceQueued } from '../../lib/announce-queued';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import type { Rect } from '../video-compare/stage-layout';
import type { usePageGestures } from './use-page-gestures';

/** What there is to say in the middle of the stage, instead of or on top of the video. */
export type StageNotice =
  | 'loading'
  | {
      words: string;
      tryAgain?: () => void;
      /** What the button says, where it does something else than trying again. */
      action?: string;
      /** It is being done. */
      isWorking?: boolean;
      /** A screen reader has it already. `useOwnWords` reads out how the climber's own video is doing. */
      isReadOut?: boolean;
    };

export type WatchStill = Pick<ImageProps, 'source' | 'cachePolicy'>;

/** What a screen reader has for a swipe. Null at the ends. */
export type PageTurns = {
  onNext: (() => void) | null;
  /** The next page has no video on it. */
  isLast: boolean;
  onPrevious: (() => void) | null;
};

type WatchStageProps = {
  /** What it is, for a screen reader: whose video. */
  label: string;
  /** Everything above the bar, and where in it the video is. */
  room: Rect;
  frame: Rect;
  /** Moves the video out of the way of the comments. */
  frameStyle?: ComponentProps<typeof Animated.View>['style'];
  /** The video. */
  children?: ReactNode;
  /** Shows until the video does. */
  still: WatchStill | null;
  notice: StageNotice | null;
  gesture: ReturnType<typeof usePageGestures>;
  /** The one thing a screen reader can do with the video itself. Null while there is nothing to play. */
  tap: { hint: string; run: () => void } | null;
  /** What a page out of sight has to say waits until they are there. */
  isActive: boolean;
  turns?: PageTurns;
};

/** The room for the video. Session replay never sees what is in here. */
export function WatchStage({
  label,
  room,
  frame,
  frameStyle,
  children,
  still,
  notice,
  gesture,
  tap,
  isActive,
  turns,
}: WatchStageProps) {
  const { t } = useTranslation('video');
  const says = typeof notice === 'string' ? null : notice;
  // It comes up long after the screen was read, and nothing else tells a screen reader the wait is over.
  const news = says && !says.isReadOut ? says.words : null;
  useEffect(() => {
    if (news && isActive) {
      announceQueued(news);
    }
  }, [news, isActive]);
  const actions = [
    { name: 'activate', run: tap?.run },
    { name: 'next', label: turns?.isLast ? t('pager.toEnd') : t('pager.next'), run: turns?.onNext },
    { name: 'previous', label: t('pager.previous'), run: turns?.onPrevious },
  ].filter(({ run }) => run);
  const act = ({ nativeEvent }: AccessibilityActionEvent) =>
    actions.find(({ name }) => name === nativeEvent.actionName)?.run?.();
  return (
    <PostHogMaskView style={[styles.stage, room]}>
      <GestureDetector gesture={gesture}>
        <View
          style={styles.fill}
          accessible
          accessibilityRole={tap ? 'button' : 'image'}
          accessibilityLabel={label}
          accessibilityHint={tap?.hint}
          accessibilityActions={actions}
          onAccessibilityAction={actions.length > 0 ? act : undefined}
          testID="watch-stage"
        >
          <Animated.View style={[styles.frame, frame, frameStyle]}>
            {children}
            {still ? <Image {...still} style={styles.over} contentFit="contain" /> : null}
          </Animated.View>
        </View>
      </GestureDetector>
      {notice === 'loading' ? (
        <View style={[styles.over, styles.notice, styles.untouchable]}>
          <ActivityIndicator color={storyColors.label} accessibilityLabel={t('compare.loadingOne')} />
        </View>
      ) : null}
      {says ? (
        <View style={[styles.over, styles.notice, still ? styles.dim : null]}>
          <Text variant="body" color={storyColors.label} style={styles.words} accessibilityRole="alert">
            {says.words}
          </Text>
          {says.tryAgain ? (
            <Button
              title={says.action ?? t('sent.tryAgain')}
              variant="tonal"
              over="content"
              loading={says.isWorking}
              disabled={says.isWorking}
              onPress={says.tryAgain}
            />
          ) : null}
        </View>
      ) : null}
    </PostHogMaskView>
  );
}

const styles = StyleSheet.create({
  stage: { position: 'absolute', overflow: 'hidden' },
  fill: { flex: 1 },
  frame: { position: 'absolute' },
  over: { ...StyleSheet.absoluteFill },
  untouchable: { pointerEvents: 'none' },
  notice: { alignItems: 'center', justifyContent: 'center', gap: spacing[4], padding: spacing[8] },
  dim: { backgroundColor: 'rgba(0,0,0,0.65)' },
  words: { textAlign: 'center' },
});
