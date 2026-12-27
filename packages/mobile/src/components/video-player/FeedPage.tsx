import { useCallback, useEffect, useMemo, useRef, type ReactNode, type RefObject } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import { placeVideo, type VideoLayout } from '@boardsesh/video-edit';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useOneTap } from '../../hooks/use-one-tap';
import { useScreenReaderEnabled } from '../../hooks/use-screen-reader-enabled';
import { spacing } from '../../theme/tokens';
import { COMPARE_TEXT_SCALE } from '../video-compare/compare-styles';
import type { CompareMenuAction } from '../video-compare/CompareTopBar';
import type { TransportSound } from '../video-compare/CompareTransport';
import type { Size } from '../video-compare/stage-layout';
import type { Playback } from '../video-compare/use-deck';
import { useCommentsStage, type OpenComments } from '../video-comments/use-comments-stage';
import { CONTROLS, CONTROLS_GAP, pageLayout, UNDER_NAMES } from './page-layout';
import { PageScrubber, type LineLook } from './PageScrubber';
import { PageTop, type PageTopExtras } from './PageTop';
import { FIRST_SLOW } from './slow-speed';
import { speedWithSign } from './SpeedBar';
import { StudyControls } from './StudyControls';
import { useFade } from './use-fade';
import { usePageGestures } from './use-page-gestures';
import { usePartLoop } from './use-part-loop';
import { useStudy, type UnderFinger } from './use-study';
import { useStudyRow } from './use-study-row';
import { useTapFlash } from './use-tap-flash';
import { VideoPill } from './VideoPill';
import { WatchStage, type PageTurns, type StageNotice, type WatchStill } from './WatchStage';

/**
 * How far above the last line the dark starts, at the usual text size, and from where it gets darker quickly: behind
 * the names. What is over them is for the upper buttons of the rail, which are white on what can be a white wall.
 */
const FADE_ABOVE = 340;
const NAMES_FADE_ABOVE = 190;
/** Under the row of ✕, where the video's own pill can be. */
const HOLD_BELOW = CONTROLS + CONTROLS_GAP;
const FADE = ['rgba(0,0,0,0)', 'rgba(0,0,0,0.25)', 'rgba(0,0,0,0.65)', 'rgba(0,0,0,0.65)'] as const;

/** `aspect`: width over height of all of it. */
export type FootageCrop = { aspect: number; layout: VideoLayout };

/** What is on a page whether or not its video is there. */
export type PageParts = {
  /** Whose video it is, for a screen reader. */
  label: string;
  /** As it was filmed. Null until the server has said. */
  size: Size | null;
  /** The part of the footage that shows, in a frame of `size`. Only a private video still has the rest. */
  crop?: FootageCrop | null;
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
  /** Under everything else, such as the two answers while sorting. The rest of the page goes up by its height. */
  under?: { height: number; node: ReactNode } | null;
  /** What Loop plays over and over, such as a finish that was found. Without it, the seconds around the playhead. */
  part?: readonly [number, number] | null;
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
  /** The still for behind the video. Unlike `still` it stays there once the video shows. */
  backdrop?: WatchStill | null;
  /** All speeds are there at all times, as they chose in Settings › Videos. */
  hasAllSpeeds?: boolean;
  /** Called once they know that a drag goes through the video. Null when they already do. */
  onDragHintSeen?: (() => void) | null;
  /** The slow speed they picked last, on any video. A page on its own keeps one itself. */
  lastSlow?: RefObject<number>;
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
  crop = null,
  still,
  names,
  rail,
  isRailHidden = false,
  menu,
  onClose,
  top: topExtras,
  under = null,
  part = null,
  sound,
  like,
  comments = null,
  areWordsAway,
  playback,
  finger,
  notice,
  hasControls,
  isActive,
  backdrop = null,
  hasAllSpeeds = false,
  onDragHintSeen = null,
  lastSlow,
  turns,
  children,
}: FeedPageProps) {
  const { t } = useTranslation('video');
  const { width, height, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const underHeight = under?.height ?? 0;
  const layout = useMemo(
    () => pageLayout({ width, height }, insets, size, !isRailHidden, underHeight),
    [width, height, insets, underHeight, size, isRailHidden],
  );
  const { room, video } = layout;
  const footage = useMemo(() => crop && placeVideo(video, crop.aspect, crop.layout), [crop, video]);

  const { deck, timeline, view, ready, playhead } = playback;
  const ownSlow = useRef(FIRST_SLOW);
  const study = useStudy(playback, finger, lastSlow ?? ownSlow);
  const { isStudying, touch, grab: take, release, cutOff, nudge, setRate, hold, letGo } = study;
  const { toggleLoop, grab } = usePartLoop(playback, part, take);
  const isScreenReaderOn = useScreenReaderEnabled();
  // At the very end it is about to start over, which is no reason to change the buttons.
  const isPaused = ready && view.phase === 'paused';
  const row = useStudyRow({ isActive, isPaused, rate: view.rate, touch, hasAllSpeeds, isScreenReaderOn });
  const { isResting, open, keepOpen, fold } = row;
  const { flash, burst, clear, mark } = useTapFlash();
  const { frameStyle, panel } = useCommentsStage(comments, layout, playback);
  const wasPaused = useRef(false);
  const toggle = useCallback(() => {
    wasPaused.current = isPaused;
    flash(isPaused ? 'play.fill' : 'pause.fill');
    if (isPaused) {
      fold();
    }
    deck.toggle();
  }, [flash, isPaused, fold, deck]);
  const onNudge = useCallback(
    (by: number) => {
      nudge(by);
      keepOpen();
    },
    [nudge, keepOpen],
  );
  const onLoop = useCallback(() => {
    toggleLoop();
    keepOpen();
  }, [toggleLoop, keepOpen]);
  const onRate = useCallback(
    (rate: number) => {
      setRate(rate);
      // With all speeds always there none of them goes away, so a speed doesn't open the rest of the row. Out of slow
      // motion it was open, and goes as slowly as after any other touch.
      (hasAllSpeeds && view.rate >= 1 ? keepOpen : open)();
    },
    [setRate, hasAllSpeeds, view.rate, keepOpen, open],
  );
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
  const { onTap, onAccessibilityTap } = useOneTap(toggle);
  const gesture = usePageGestures({
    isEnabled: ready && isActive,
    width: video.width,
    total: timeline.total,
    playhead,
    onTap,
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
  const isAway = panel !== null || (isStudying && hasFootage && !isScreenReaderOn);
  useEffect(() => {
    if (areWordsAway) {
      areWordsAway.current = isAway;
    }
  }, [areWordsAway, isAway]);
  const fadeStyle = useFade(isAway);
  /** Under a finger that holds or drags there is only footage, and the line. */
  const isBare = touch !== null && !isScreenReaderOn;

  const hasHint = onDragHintSeen !== null && isResting && !isAway && !isBare && !isScreenReaderOn && hasFootage;
  const wasHinted = useRef(false);
  useEffect(() => {
    wasHinted.current ||= hasHint;
    // They found it, or they had the whole of their first pause to read it.
    if (touch === 'drag' || (wasHinted.current && !isResting)) {
      wasHinted.current = false;
      onDragHintSeen?.();
    }
  }, [hasHint, touch, isResting, onDragHintSeen]);

  const lineLook = (): LineLook => {
    if (touch) {
      return touch === 'drag' ? 'held' : 'thin';
    }
    return isActive && (isResting || isStudying) ? 'big' : 'thin';
  };
  const lastLine = height - layout.names.bottom - UNDER_NAMES;
  const videoBottom = room.top + video.top + video.height;
  const textScale = Math.min(Math.max(fontScale, 1), COMPARE_TEXT_SCALE);
  const fadeHeight = Math.min(videoBottom - lastLine + FADE_ABOVE * textScale, (room.height * 2) / 3);
  /** So far above the last line, as a share of the fade from its top. */
  const inFade = (above: number) =>
    Math.min(1, Math.max(0, (fadeHeight - (videoBottom - lastLine) - above * textScale) / fadeHeight));
  return (
    <View style={styles.page}>
      {panel ? null : (
        <PageTop
          top={layout.top}
          menu={menu}
          sound={hasControls ? sound : null}
          isAway={isBare}
          onClose={onClose}
          {...topExtras}
        />
      )}
      <WatchStage
        label={label}
        room={room}
        frame={video}
        frameStyle={frameStyle}
        still={still}
        footage={footage}
        backdrop={layout.hasBackdrop ? backdrop : null}
        isBackdropAway={panel !== null}
        notice={notice}
        gesture={gesture}
        isActive={isActive}
        turns={panel ? undefined : turns}
        tap={ready ? { hint: isPaused ? t('compare.play') : t('compare.pause'), run: onAccessibilityTap } : null}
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
        {names && layout.namesOnVideo && fadeHeight > 0 ? (
          <LinearGradient
            colors={FADE}
            // As dark as it gets from the last line down, wherever the video ends.
            locations={[0, inFade(NAMES_FADE_ABOVE), inFade(0), 1]}
            style={[
              styles.fade,
              {
                left: room.left + video.left,
                width: video.width,
                bottom: height - videoBottom,
                height: fadeHeight,
              },
            ]}
          />
        ) : null}
        <View style={[styles.placed, styles.names, layout.names]}>
          {hasHint ? <VideoPill words={t('player.dragHint')} variant="footnote" testID="drag-hint" /> : null}
          <View style={styles.betweenTouchable}>{names}</View>
        </View>
        <View style={[styles.placed, layout.rail]}>{rail}</View>
      </Animated.View>
      {panel ? null : mark}
      {hasControls && !panel ? (
        <>
          <View style={[styles.placed, { left: room.left, width: room.width, top: layout.scrubberTop }]}>
            <PageScrubber
              playhead={playhead}
              total={timeline.total}
              elapsed={view.elapsed}
              loop={view.loop}
              look={lineLook()}
              hasTimes={isResting && touch === null}
              lineAt={layout.line - layout.scrubberTop}
              disabled={!isActive}
              onGrab={grab}
              onSeek={deck.seek}
              onRelease={release}
              onCutOff={cutOff}
              accessibilityLabel={t('compare.position')}
            />
          </View>
          <StudyControls
            place={layout.controls}
            hasTools={row.hasTools}
            hasSpeeds={row.hasSpeeds}
            hasPlay={isScreenReaderOn}
            isPaused={isPaused}
            rate={view.rate}
            looping={view.loop !== null}
            isAway={isBare}
            disabled={!ready || !isActive}
            onToggle={deck.toggle}
            onNudge={onNudge}
            onLoop={onLoop}
            onRate={onRate}
            onOpen={open}
          />
          {touch === 'hold' ? (
            <View style={[styles.holding, { top: layout.top + HOLD_BELOW }]}>
              <VideoPill words={t('player.holding', { speed: speedWithSign(view.rate) })} testID="hold-pill" />
            </View>
          ) : null}
        </>
      ) : null}
      {under && !panel ? (
        <View style={[styles.placed, layout.under]} testID="page-under">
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
  names: { alignItems: 'stretch', gap: spacing[2] },
  holding: { position: 'absolute', left: 0, right: 0, alignItems: 'center', pointerEvents: 'none' },
  fade: { position: 'absolute', pointerEvents: 'none' },
});
