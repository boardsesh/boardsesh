import { LinearGradient } from 'expo-linear-gradient';
import { memo, useCallback, useMemo, useRef, type ReactNode } from 'react';
import { StyleSheet, View, type AccessibilityActionEvent, type LayoutChangeEvent } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { springs } from '../../theme/animations';
import { spacing } from '../../theme/tokens';
import { storyColors } from './story-palette';
import { StoryPageReveal } from './StoryPageReveal';
import { StoryProgressBar } from './StoryProgressBar';
import { StoryTopBar, type StoryTopBarAction } from './StoryTopBar';
import type { StoryPlayer } from './use-story-player';

// A full-screen story: close leading and Next trailing in the top bar, 3pt
// segments under it, one page below with no buttons under the content. Tap the
// right of a page for the next one and the left for the one before, hold to
// pause, pull down to leave. It knows nothing about what it plays: the caller
// draws the page, names it for VoiceOver and owns the clock (`useStoryPlayer`).

export type StoryPlayerLabels = {
  /** The close button's spoken name. */
  close: string;
  /** The visible Next in the top bar. */
  next: string;
  /** The page host's next and previous actions, for VoiceOver and Switch Control. */
  nextPage: string;
  previousPage: string;
};

export type StoryPlayerViewProps = {
  pageCount: number;
  player: StoryPlayer;
  /** The story's name, read when VoiceOver lands on the page. */
  title: string;
  /** "Page 2 of 6. Your words for the page.": the page host's VoiceOver value. */
  pageDescription: string;
  labels: StoryPlayerLabels;
  /** Motion on: the page rise. Off under Reduce Motion. */
  animate: boolean;
  /** Reduce Motion or a screen reader: the progress segments stay still. */
  staticProgress: boolean;
  /** The last page's trailing action (Share). Null leaves the close alone, as a Done would only repeat it. */
  finalAction: StoryTopBarAction | null;
  onClose: () => void;
  /** The current page. */
  children: ReactNode;
};

// A tap on the left third goes back, anywhere else moves on, as in every story player.
const BACK_ZONE = 0.3;
const TAP_MAX_MS = 250;
const HOLD_MIN_MS = 220;
const DISMISS_DISTANCE = 120;
const DISMISS_VELOCITY = 900;

export const StoryPlayerView = memo(function StoryPlayerView({
  pageCount,
  player,
  title,
  pageDescription,
  labels,
  animate,
  staticProgress,
  finalAction,
  onClose,
  children,
}: StoryPlayerViewProps) {
  const insets = useSafeAreaInsets();
  const { state, clock, next, back, hold, release } = player;
  const lastPage = state.index >= pageCount - 1;

  const width = useRef(0);
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    width.current = event.nativeEvent.layout.width;
  }, []);
  const onTap = useCallback((x: number) => (x < width.current * BACK_ZONE ? back() : next()), [back, next]);

  const dragY = useSharedValue(0);
  const gesture = useMemo(() => {
    const tap = Gesture.Tap()
      .maxDuration(TAP_MAX_MS)
      .onEnd((event, success) => {
        if (success) {
          runOnJS(onTap)(event.x);
        }
      });
    const press = Gesture.LongPress()
      .minDuration(HOLD_MIN_MS)
      .onStart(() => runOnJS(hold)())
      .onFinalize(() => runOnJS(release)());
    const pull = Gesture.Pan()
      .activeOffsetY(12)
      .failOffsetX([-24, 24])
      .onStart(() => runOnJS(hold)())
      .onUpdate((event) => {
        dragY.value = Math.max(0, event.translationY);
      })
      .onEnd((event) => {
        if (event.translationY > DISMISS_DISTANCE || event.velocityY > DISMISS_VELOCITY) {
          runOnJS(onClose)();
        } else {
          dragY.value = withSpring(0, springs.interactive);
        }
      })
      .onFinalize(() => runOnJS(release)());
    return Gesture.Race(pull, Gesture.Exclusive(press, tap));
  }, [onTap, hold, release, onClose, dragY]);
  const dragStyle = useAnimatedStyle(() => ({ transform: [{ translateY: dragY.value }] }));

  const onAccessibilityAction = useCallback(
    ({ nativeEvent }: AccessibilityActionEvent) => {
      if (nativeEvent.actionName === 'increment' || nativeEvent.actionName === 'next') {
        next();
      } else if (nativeEvent.actionName === 'decrement' || nativeEvent.actionName === 'previous') {
        back();
      }
    },
    [next, back],
  );
  const accessibilityActions = useMemo(
    () => [
      { name: 'increment' },
      { name: 'decrement' },
      { name: 'next', label: labels.nextPage },
      { name: 'previous', label: labels.previousPage },
    ],
    [labels.nextPage, labels.previousPage],
  );
  const trailing = useMemo<StoryTopBarAction | null>(
    () => (lastPage ? finalAction : { label: labels.next, kind: 'forward', onPress: next }),
    [lastPage, finalAction, labels.next, next],
  );

  return (
    <View style={styles.root} accessibilityViewIsModal onAccessibilityEscape={onClose}>
      {/* Background only: the wash fades out before the middle of the page, where board art sits. */}
      <LinearGradient
        pointerEvents="none"
        colors={[storyColors.wash, storyColors.washClear]}
        locations={[0, 0.45]}
        style={StyleSheet.absoluteFill}
      />
      <Animated.View style={[styles.fill, dragStyle]}>
        <View style={{ paddingTop: insets.top }}>
          <StoryTopBar closeLabel={labels.close} onClose={onClose} trailing={trailing} />
          <View style={styles.segments}>
            <StoryProgressBar pageCount={pageCount} index={state.index} clock={clock} staticBars={staticProgress} />
          </View>
        </View>
        <GestureDetector gesture={gesture}>
          <View
            style={[styles.fill, { paddingBottom: Math.max(insets.bottom, spacing[4]) }]}
            onLayout={onLayout}
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel={title}
            accessibilityValue={{ text: pageDescription }}
            accessibilityActions={accessibilityActions}
            onAccessibilityAction={onAccessibilityAction}
          >
            <StoryPageReveal key={state.index} animate={animate}>
              {children}
            </StoryPageReveal>
          </View>
        </GestureDetector>
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: storyColors.ground },
  fill: { flex: 1 },
  segments: { paddingHorizontal: spacing[4], paddingTop: spacing[1] },
});
