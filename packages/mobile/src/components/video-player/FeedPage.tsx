import { useCallback, useMemo, type ReactNode, type RefObject } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import Animated, { useAnimatedStyle, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useReduceMotion } from '../../hooks/use-reduce-motion';
import { useScreenReaderEnabled } from '../../hooks/use-screen-reader-enabled';
import { AppMenu } from '../AppMenu';
import { ChromeIconButton } from '../ChromeIconButton';
import { storyColors } from '../story-player/story-palette';
import { COMPARE_TEXT_SCALE } from '../video-compare/compare-styles';
import type { CompareMenuAction } from '../video-compare/CompareTopBar';
import type { TransportSound } from '../video-compare/CompareTransport';
import type { Size } from '../video-compare/stage-layout';
import type { Playback } from '../video-compare/use-deck';
import { overVideo } from './over-video';
import { PageBar } from './PageBar';
import { pageLayout } from './page-layout';
import { PageScrubber, SCRUBBER_ABOVE } from './PageScrubber';
import { usePageGestures } from './use-page-gestures';
import { useStudy, type UnderFinger } from './use-study';
import { useTapFlash } from './use-tap-flash';
import { WatchStage, type StageNotice, type WatchStill } from './WatchStage';

const FADE_MS = 160;
/** How far up the video the dark behind the names starts, at the usual text size. */
const FADE_HEIGHT = 190;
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
  menu: CompareMenuAction[];
  onClose: () => void;
  /** Null for a video with nothing to hear. */
  sound: TransportSound | null;
};

type FeedPageProps = PageParts & {
  playback: Playback;
  /** For whoever makes the players. See `useStudy`. */
  finger: RefObject<UnderFinger | null>;
  notice: StageNotice | null;
  /** False when no video is going to come. */
  hasControls: boolean;
  /** The video. */
  children?: ReactNode;
};

/**
 * One video on a whole screen. It knows nothing about the page before or after it: whoever shows several
 * decides which of them plays (`VideoPage`), and keeps for all of them what outlives one video, like the sound.
 */
export function FeedPage({
  label,
  size,
  still,
  names,
  rail,
  menu,
  onClose,
  sound,
  playback,
  finger,
  notice,
  hasControls,
  children,
}: FeedPageProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { width, height, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const layout = useMemo(() => pageLayout({ width, height }, insets, size), [width, height, insets, size]);
  const { room, video, bar } = layout;

  const { deck, timeline, view, ready, playhead } = playback;
  const { isStudying, grab, release, cutOff, nudge, setRate, hold, letGo } = useStudy(playback, finger);
  // At the very end it is about to start over, which is no reason to change the buttons.
  const isPaused = ready && view.phase === 'paused';
  const { flash, mark } = useTapFlash();
  const toggle = useCallback(() => {
    flash(isPaused ? 'play.fill' : 'pause.fill');
    deck.toggle();
  }, [flash, isPaused, deck]);
  const gesture = usePageGestures({
    isEnabled: ready,
    width: video.width,
    total: timeline.total,
    playhead,
    onTap: toggle,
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
  const isAway = isStudying && hasFootage && !isScreenReaderOn;
  const reduceMotion = useReduceMotion();
  const fadeStyle = useAnimatedStyle(
    () => ({ opacity: withTiming(isAway ? 0 : 1, { duration: reduceMotion ? 0 : FADE_MS }) }),
    [isAway, reduceMotion],
  );
  return (
    <View style={styles.page}>
      <View style={[styles.top, { top: layout.top, left: insets.left + 16, right: insets.right + 16 }]}>
        <ChromeIconButton
          icon="close"
          onPress={onClose}
          accessibilityLabel={common('actions.close')}
          color={storyColors.progress}
          style={overVideo.circle}
        />
        {menu.length > 0 ? (
          <View style={[styles.menu, overVideo.circle]}>
            <AppMenu
              iconName="more"
              iconAppearance="plain"
              iconColor={storyColors.progress}
              accessibilityLabel={t('compare.options')}
              actions={menu}
              onSelectIndex={(index) => menu[index]?.onSelect()}
            />
          </View>
        ) : null}
      </View>
      <WatchStage
        label={label}
        room={room}
        frame={video}
        still={still}
        notice={notice}
        gesture={gesture}
        tap={ready ? { hint: isPaused ? t('compare.play') : t('compare.pause'), run: toggle } : null}
      >
        {children}
      </WatchStage>
      <Animated.View
        style={[styles.over, isAway ? styles.untouchable : styles.betweenTouchable, fadeStyle]}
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
      {mark}
      {hasControls ? (
        <>
          <View style={[styles.placed, { left: room.left, width: room.width, top: bar.top - SCRUBBER_ABOVE }]}>
            <PageScrubber
              playhead={playhead}
              total={timeline.total}
              elapsed={view.elapsed}
              loop={view.loop}
              isBig={isPaused || isStudying}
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
              disabled={!ready}
              sound={sound}
              onToggle={deck.toggle}
              onNudge={nudge}
              onLoop={deck.toggleLoop}
              onRate={setRate}
            />
          </View>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#000' },
  /** First for a screen reader, and still in front of the video. */
  top: {
    position: 'absolute',
    zIndex: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    pointerEvents: 'box-none',
  },
  menu: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  over: { ...StyleSheet.absoluteFill },
  untouchable: { pointerEvents: 'none' },
  betweenTouchable: { pointerEvents: 'box-none' },
  placed: { position: 'absolute', pointerEvents: 'box-none' },
  fade: { position: 'absolute', pointerEvents: 'none' },
});
