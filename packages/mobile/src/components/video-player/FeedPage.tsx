import { useCallback, useEffect, useMemo, useRef, type ReactNode, type RefObject } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import Animated, { useAnimatedStyle, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useReduceMotion } from '../../hooks/use-reduce-motion';
import { useScreenReaderEnabled } from '../../hooks/use-screen-reader-enabled';
import { COMPARE_TEXT_SCALE } from '../video-compare/compare-styles';
import type { CompareMenuAction } from '../video-compare/CompareTopBar';
import type { TransportSound } from '../video-compare/CompareTransport';
import type { Size } from '../video-compare/stage-layout';
import type { Playback } from '../video-compare/use-deck';
import { useCommentsStage, type OpenComments } from '../video-comments/use-comments-stage';
import { PageBar } from './PageBar';
import { pageLayout } from './page-layout';
import { PageScrubber, SCRUBBER_ABOVE } from './PageScrubber';
import { PageTop, type PageTopExtras } from './PageTop';
import { usePageGestures } from './use-page-gestures';
import { useStudy, type UnderFinger } from './use-study';
import { useTapFlash } from './use-tap-flash';
import { WatchStage, type PageTurns, type StageNotice, type WatchStill } from './WatchStage';

const FADE_MS = 160;
/** How far up the video the dark behind the names starts, at the usual text size. */
const FADE_HEIGHT = 219;
const FADE = ['rgba(0,0,0,0)', 'rgba(0,0,0,0.65)'] as const;

/** What is on a page whether or not its video is there. */
export type PageParts = {
  /** Whose video it is, for a screen reader. */
  label: string;
  /** As it was filmed. Null until the server has said. */
  size: Size | null;
  still: WatchStill | null;
  /** `VideoNames`, bottom left. */
  names: ReactNode;
  /** `VideoRail`, on the right. */
  rail: ReactNode;
  /** They hid all of the rail, on every video, so the names get its room. */
  isRailHidden?: boolean;
  menu: CompareMenuAction[];
  onClose: () => void;
  /** What else is in the bar, for a climber's own private video. */
  top?: PageTopExtras;
  /** Under the speeds, such as the two answers while sorting. The video makes room for it. */
  under?: { height: number; node: ReactNode } | null;
  /** Null for a video with nothing to hear. */
  sound: TransportSound | null;
  /** For a double tap. False when it was not liked. Null when it can't be, and then two taps are two taps. */
  like: (() => boolean) | null;
  /** The comments, while they are open. Only the video stays on the page then. */
  comments?: OpenComments | null;
  /** Filled in by the page: whether the names and the rail are away, as in slow motion and under the comments. */
  areWordsAway?: RefObject<boolean>;
};

type FeedPageProps = PageParts & {
  playback: Playback;
  /** For whoever makes the players. See `useStudy`. */
  finger: RefObject<UnderFinger | null>;
  notice: StageNotice | null;
  /** False when no video is going to come. */
  hasControls: boolean;
  /** The one in front of them. Half of the next one shows during a swipe, and that half does nothing. */
  isActive: boolean;
  /** To the videos before and after this one. */
  turns?: PageTurns;
  /** The video. */
  children?: ReactNode;
};

/**
 * One video on a whole screen. It knows nothing about the page before or after it: whoever shows several
 * decides which of them plays (`VideoPager`), and keeps for all of them what outlives one video, like the sound.
 */
export function FeedPage({
  label,
  size,
  still,
  names,
  rail,
  isRailHidden = false,
  menu,
  onClose,
  top: topExtras,
  under = null,
  sound,
  like,
  comments = null,
  areWordsAway,
  playback,
  finger,
  notice,
  hasControls,
  isActive,
  turns,
  children,
}: FeedPageProps) {
  const { t } = useTranslation('video');
  const { width, height, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const underHeight = under?.height ?? 0;
  const layout = useMemo(
    () => pageLayout({ width, height }, { ...insets, bottom: insets.bottom + underHeight }, size, !isRailHidden),
    [width, height, insets, underHeight, size, isRailHidden],
  );
  const { room, video, bar } = layout;

  const { deck, timeline, view, ready, playhead } = playback;
  const { isStudying, grab, release, cutOff, nudge, setRate, hold, letGo } = useStudy(playback, finger);
  // At the very end it is about to start over, which is no reason to change the buttons.
  const isPaused = ready && view.phase === 'paused';
  const { flash, burst, clear, mark } = useTapFlash();
  const { frameStyle, panel } = useCommentsStage(comments, layout, playback);
  const wasPaused = useRef(false);
  const toggle = useCallback(() => {
    wasPaused.current = isPaused;
    flash(isPaused ? 'play.fill' : 'pause.fill');
    deck.toggle();
  }, [flash, isPaused, deck]);
  const { left, top } = room;
  const likeAt = useCallback(
    (x: number, y: number) => {
      // The first of the two taps stopped the video, or started it.
      if (wasPaused.current) {
        deck.pause();
      } else {
        // Not `playOn`, which stays where it is just before the end.
        deck.send({ type: 'play' });
      }
      if (like?.()) {
        burst({ x: left + x, y: top + y });
      } else {
        clear();
      }
    },
    [deck, like, burst, clear, left, top],
  );
  const gesture = usePageGestures({
    isEnabled: ready && isActive,
    width: video.width,
    total: timeline.total,
    playhead,
    onTap: toggle,
    onTapAgain: panel ? null : like && likeAt,
    onHold: hold,
    onLetGo: letGo,
    onGrab: grab,
    onSeek: deck.seek,
    onRelease: release,
    onCutOff: cutOff,
  });

  // With something to say there is no footage to look at. And a screen reader can only find what is on the
  // screen, so for one nothing goes away.
  const hasFootage = notice === null || notice === 'loading';
  const isScreenReaderOn = useScreenReaderEnabled();
  const isAway = panel !== null || (isStudying && hasFootage && !isScreenReaderOn);
  useEffect(() => {
    if (areWordsAway) {
      areWordsAway.current = isAway;
    }
  }, [areWordsAway, isAway]);
  const reduceMotion = useReduceMotion();
  const fadeStyle = useAnimatedStyle(
    () => ({ opacity: withTiming(isAway ? 0 : 1, { duration: reduceMotion ? 0 : FADE_MS }) }),
    [isAway, reduceMotion],
  );
  return (
    <View style={styles.page}>
      {panel ? null : <PageTop top={layout.top} menu={menu} onClose={onClose} {...topExtras} />}
      <WatchStage
        label={label}
        room={room}
        frame={video}
        frameStyle={frameStyle}
        still={still}
        notice={notice}
        gesture={gesture}
        isActive={isActive}
        turns={panel ? undefined : turns}
        tap={ready ? { hint: isPaused ? t('compare.play') : t('compare.pause'), run: toggle } : null}
      >
        {children}
      </WatchStage>
      <Animated.View
        // Also nothing to press in the names or on the rail of a page that is only half in view.
        style={[styles.over, isAway || !isActive ? styles.untouchable : styles.betweenTouchable, fadeStyle]}
        accessibilityElementsHidden={isAway}
        importantForAccessibility={isAway ? 'no-hide-descendants' : 'auto'}
        testID="page-words"
      >
        {names && layout.namesOnVideo ? (
          <LinearGradient
            colors={FADE}
            style={[
              styles.fade,
              {
                left: room.left + video.left,
                width: video.width,
                bottom: height - bar.top,
                height: Math.min(room.height / 2, FADE_HEIGHT * Math.min(Math.max(fontScale, 1), COMPARE_TEXT_SCALE)),
              },
            ]}
          />
        ) : null}
        <View style={[styles.placed, layout.names]}>{names}</View>
        <View style={[styles.placed, layout.rail]}>{rail}</View>
      </Animated.View>
      {panel ? null : mark}
      {hasControls && !panel ? (
        <>
          <View style={[styles.placed, { left: room.left, width: room.width, top: bar.top - SCRUBBER_ABOVE }]}>
            <PageScrubber
              playhead={playhead}
              total={timeline.total}
              elapsed={view.elapsed}
              loop={view.loop}
              isBig={isPaused || isStudying}
              disabled={!isActive}
              onGrab={grab}
              onSeek={deck.seek}
              onRelease={release}
              onCutOff={cutOff}
              accessibilityLabel={t('compare.position')}
            />
          </View>
          <View style={[styles.placed, { left: bar.left, width: bar.width, top: bar.top + bar.controlsTop }]}>
            <PageBar
              isPaused={isPaused}
              rate={view.rate}
              looping={view.loop !== null}
              elapsed={view.elapsed}
              total={timeline.total}
              disabled={!ready || !isActive}
              sound={sound}
              onToggle={deck.toggle}
              onNudge={nudge}
              onLoop={deck.toggleLoop}
              onRate={setRate}
            />
          </View>
        </>
      ) : null}
      {under && !panel ? (
        <View
          style={[styles.placed, { left: bar.left, width: bar.width, bottom: insets.bottom, height: under.height }]}
        >
          {under.node}
        </View>
      ) : null}
      {panel}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#000' },
  over: { ...StyleSheet.absoluteFill },
  untouchable: { pointerEvents: 'none' },
  betweenTouchable: { pointerEvents: 'box-none' },
  placed: { position: 'absolute', pointerEvents: 'box-none' },
  fade: { position: 'absolute', pointerEvents: 'none' },
});
