import { useEffect, type ComponentProps, type ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, View, type AccessibilityActionEvent } from 'react-native';
import { Image, type ImageProps } from 'expo-image';
import { useTranslation } from 'react-i18next';
import { GestureDetector } from 'react-native-gesture-handler';
import { PostHogMaskView } from 'posthog-react-native';
import Animated from 'react-native-reanimated';
import { announceQueued } from '../../lib/announce-queued';
import { rowAccessibilityActionsWith } from '../../lib/row-accessibility-actions';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import type { Rect } from '../video-compare/stage-layout';
import { useFade } from './use-fade';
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

/** Behind the video, so blurred that nobody looks at it. */
const BLUR = 40;

/** The video's own still behind it, blurred and dark. It is drawn once, and nothing in it moves. */
function Backdrop({ still, isAway }: { still: WatchStill; isAway: boolean }) {
  const fadeStyle = useFade(isAway);
  return (
    <Animated.View
      style={[styles.over, styles.untouchable, fadeStyle]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID="page-backdrop"
    >
      <Image {...still} style={styles.over} contentFit="cover" blurRadius={BLUR} />
      <View style={[styles.over, styles.darker]} />
    </Animated.View>
  );
}

type WatchStageProps = {
  /** What it is, for a screen reader: whose video. */
  label: string;
  /** What the video has of the page, and where in it the video is. */
  room: Rect;
  frame: Rect;
  /** Moves the video out of the way of the comments. */
  frameStyle?: ComponentProps<typeof Animated.View>['style'];
  /** The video. */
  children?: ReactNode;
  /** Shows until the video does. */
  still: WatchStill | null;
  /** Where all of the footage is in `frame`, when only a part of it shows. */
  footage?: Rect | null;
  /** For what the video leaves free of the page. Null leaves that black. */
  backdrop: WatchStill | null;
  /** Black for now, and the still stays ready behind it. */
  isBackdropAway: boolean;
  notice: StageNotice | null;
  gesture: ReturnType<typeof usePageGestures>;
  /** The one thing a screen reader can do with the video itself. Null while there is nothing to play. */
  tap: { hint: string; run: () => void } | null;
  /** What a page out of sight has to say waits until they are there. */
  isActive: boolean;
  turns?: PageTurns;
};

/** The video, and its still behind it. Session replay never sees what is in here. */
export function WatchStage({
  label,
  room,
  frame,
  frameStyle,
  children,
  still,
  footage = null,
  backdrop,
  isBackdropAway,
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
  const pages = [
    { action: { name: 'next', label: turns?.isLast ? t('pager.toEnd') : t('pager.next') }, run: turns?.onNext },
    { action: { name: 'previous', label: t('pager.previous') }, run: turns?.onPrevious },
  ].filter(({ run }) => run);
  const turning = pages.map(({ action }) => action);
  const actions = tap ? rowAccessibilityActionsWith(...turning) : turning;
  const act = ({ nativeEvent: { actionName } }: AccessibilityActionEvent) =>
    actionName === 'activate' ? tap?.run() : pages.find(({ action }) => action.name === actionName)?.run?.();
  const picture = (
    <>
      {children}
      {still ? <Image {...still} style={styles.over} contentFit="contain" /> : null}
    </>
  );
  return (
    // Only as big as what it hides: the whole page where the still is behind the video, and else the room.
    <PostHogMaskView style={[styles.betweenTouchable, backdrop ? styles.over : [styles.stage, room]]}>
      {backdrop ? <Backdrop still={backdrop} isAway={isBackdropAway} /> : null}
      <View style={backdrop ? [styles.stage, room] : styles.over}>
        <GestureDetector gesture={gesture}>
          <View
            style={styles.fill}
            accessible
            accessibilityRole={tap ? 'button' : 'image'}
            accessibilityLabel={label}
            accessibilityHint={tap?.hint}
            accessibilityActions={actions}
            onAccessibilityAction={actions.length > 0 ? act : undefined}
            onAccessibilityTap={tap?.run}
            testID="watch-stage"
          >
            <Animated.View style={[styles.frame, footage ? styles.cut : null, frame, frameStyle]}>
              {footage ? (
                <View style={[styles.frame, footage]} testID="cropped-footage">
                  {picture}
                </View>
              ) : (
                picture
              )}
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
      </View>
    </PostHogMaskView>
  );
}

const styles = StyleSheet.create({
  stage: { position: 'absolute', overflow: 'hidden' },
  betweenTouchable: { pointerEvents: 'box-none' },
  darker: { backgroundColor: 'rgba(0, 0, 0, 0.55)' },
  fill: { flex: 1 },
  frame: { position: 'absolute' },
  cut: { overflow: 'hidden' },
  over: { ...StyleSheet.absoluteFill },
  untouchable: { pointerEvents: 'none' },
  notice: { alignItems: 'center', justifyContent: 'center', gap: spacing[4], padding: spacing[8] },
  dim: { backgroundColor: 'rgba(0,0,0,0.65)' },
  words: { textAlign: 'center' },
});
