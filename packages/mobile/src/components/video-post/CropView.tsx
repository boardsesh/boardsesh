import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { PostHogMaskView } from 'posthog-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import type { VideoLayout } from '@boardsesh/video-edit';
import { useOneTap } from '../../hooks/use-one-tap';
import type { VideoCrop } from '../../lib/video-compare/comparison';
import { cardCorners, spacing } from '../../theme/tokens';
import { ReadableColumn } from '../ReadableColumn';
import { SheetTopBar } from '../SheetTopBar';
import { storyColors } from '../story-player/story-palette';
import { CompareText } from '../video-compare/CompareText';
import { cropAfter, fillFrame, fitInside } from '../video-compare/stage-layout';
import { useCropGesture } from '../video-compare/use-crop-gesture';
import { useStageSize } from '../video-compare/use-stage-size';
import { overVideo } from '../video-player/over-video';
import { toCrop, toLayout } from './crop-layout';
import type { EditPlayback } from './edit-playback';
import { useCropActions } from './use-crop-actions';
import { useCropTaps } from './use-crop-taps';
import { usePageTop } from './use-page-top';

const UPRIGHT = 9 / 16;
const STILL = { x: 0, y: 0 };
/** Between all of the video and a full frame. */
const FILLING = { duration: 200 };

export type CropViewProps = {
  /** Width over height of the clip. */
  aspect: number;
  first: VideoLayout;
  /** How far this clip goes in. At 1 it only moves: it has no more pixels to show. */
  mostZoom: number;
  /** The video. It fills whatever it is put in. */
  children: ReactNode;
  /** A tap on the picture plays it. */
  playback: Pick<EditPlayback, 'isPlaying' | 'canPlay' | 'toggle'>;
  /** In place of a video that isn't there yet, or never will be. */
  notice?: ReactNode;
  /** Unless there is more to do here than crop. */
  title?: string;
  /** All of the clip in the frame, with bars. There is nothing to move then. */
  showsAll?: boolean;
  /** Left out where the video always has to fill the frame. */
  onShowAll?: (showsAll: boolean) => void;
  /** This clip fills the frame by itself, and doesn't go in any further. */
  canCrop?: boolean;
  /** What else there is to change, right under the video. */
  tools?: ReactNode;
  /** Done is being saved. */
  isSaving?: boolean;
  /** The crop is not what it was. */
  onMoved?: () => void;
  onCancel: () => void;
  onDone: (layout: VideoLayout) => void;
};

/**
 * Which part of a video goes up. Fingers do all of it: one moves the video, two zoom it, and a double tap goes back
 * out. On Boardsesh it always fills 9:16, and only that shows.
 */
export function CropView({
  aspect,
  first,
  mostZoom,
  children,
  playback: { isPlaying, canPlay, toggle },
  notice,
  title,
  showsAll = false,
  onShowAll,
  canCrop = true,
  tools,
  isSaving = false,
  onMoved,
  onCancel,
  onDone,
}: CropViewProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { bottom } = useSafeAreaInsets();
  const paddingTop = usePageTop();
  const { stage, measure } = useStageSize();
  const [start] = useState(() => toCrop(aspect, first));
  // A switch that is held down goes faster than React draws.
  const latest = useRef(start);
  const [crop, setCrop] = useState(start);
  const [isTouched, setTouched] = useState(false);
  const take = useCallback(
    (next: VideoCrop) => {
      latest.current = next;
      setCrop(next);
      setTouched(true);
      onMoved?.();
    },
    [onMoved],
  );
  const frame = useMemo(() => fitInside(stage ?? { width: 0, height: 0 }, UPRIGHT), [stage]);
  const step = useCallback(
    (moved: { x: number; y: number }, zoom: number) => {
      take(cropAfter(frame, aspect, latest.current, moved, zoom, mostZoom));
      return latest.current;
    },
    [take, frame, aspect, mostZoom],
  );
  const setWhole = useMemo(
    () =>
      canCrop && onShowAll
        ? (isWhole: boolean) => {
            setTouched(true);
            onShowAll(isWhole);
          }
        : null,
    [canCrop, onShowAll],
  );
  const { shown, gesture: fingers } = useCropGesture({
    frame,
    aspect,
    isEnabled: stage !== null && canCrop && (!showsAll || setWhole !== null),
    crop,
    mostZoom,
    onCrop: take,
    isWhole: showsAll,
    onWhole: setWhole ?? undefined,
  });
  const backOut = useCallback(() => {
    if (setWhole) {
      setWhole(!showsAll);
    } else if (latest.current.zoom > 1) {
      step(STILL, 1 / latest.current.zoom);
    }
  }, [setWhole, showsAll, step]);
  const play = useCallback(() => {
    if (canPlay) {
      toggle();
    }
  }, [canPlay, toggle]);
  const { onTap, onAccessibilityTap } = useOneTap(play);
  const taps = useCropTaps(onTap, canCrop ? backOut : null);
  const gesture = useMemo(() => Gesture.Race(fingers, taps), [fingers, taps]);
  const actions = useCropActions({
    frame,
    aspect,
    crop,
    mostZoom,
    canCrop,
    isWhole: showsAll,
    setWhole,
    step,
    play: canPlay ? onAccessibilityTap : null,
  });

  const whole = useSharedValue(showsAll ? 1 : 0);
  useEffect(() => {
    whole.value = withTiming(showsAll ? 1 : 0, FILLING);
  }, [showsAll, whole]);
  const videoStyle = useAnimatedStyle(() => {
    const filled = fillFrame(frame, aspect, shown.value);
    const all = fitInside(frame, aspect);
    const between = (from: number, to: number) => from + (to - from) * whole.value;
    return {
      left: between(filled.left, all.left),
      top: between(filled.top, all.top),
      width: between(filled.width, all.width),
      height: between(filled.height, all.height),
    };
  });
  const playHint = isPlaying ? t('compare.pause') : t('compare.play');
  const moveHint = mostZoom > 1 ? t('crop.hint') : t('crop.hintMove');
  const hint = showsAll ? t('crop.hintWhole') : moveHint;
  // An untouched crop stays exactly what it was.
  const finish = () => onDone(latest.current === start ? first : toLayout(aspect, latest.current));

  return (
    <View style={[styles.page, { paddingTop, paddingBottom: Math.max(bottom, spacing[2]) }]}>
      <SheetTopBar
        title={title ?? t('crop.title')}
        leading={{ kind: 'cancel', onPress: onCancel, disabled: isSaving }}
        trailing={{
          kind: 'confirm',
          label: common('actions.done'),
          prominent: true,
          loading: isSaving,
          onPress: finish,
        }}
      />
      <View style={styles.stage} onLayout={measure} testID="crop-stage">
        {stage ? (
          <PostHogMaskView style={styles.over}>
            <GestureDetector gesture={gesture}>
              <View
                style={styles.fill}
                accessible
                accessibilityRole={canPlay ? 'button' : 'image'}
                accessibilityLabel={t('card.yours')}
                accessibilityHint={canPlay ? playHint : undefined}
                {...actions}
                testID="crop-picture"
              >
                <View style={[styles.frame, frame]}>
                  <Animated.View style={[styles.video, videoStyle]}>{children}</Animated.View>
                </View>
              </View>
            </GestureDetector>
            {/* Beside the picture, not in it: a screen reader takes the picture as one thing. */}
            <View style={[styles.around, frame]}>
              {notice}
              {canCrop && !isTouched ? (
                <View
                  style={[overVideo.pill, styles.hint]}
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                >
                  <CompareText variant="footnote" color={storyColors.label} style={styles.words}>
                    {hint}
                  </CompareText>
                </View>
              ) : null}
            </View>
          </PostHogMaskView>
        ) : null}
      </View>
      {tools ? <ReadableColumn style={styles.controls}>{tools}</ReadableColumn> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // Black like the player, so the bars of a video that has them can't be told from the page.
  page: { flex: 1, backgroundColor: '#000' },
  stage: { flex: 1, marginTop: spacing[1], marginHorizontal: spacing[4] },
  over: { ...StyleSheet.absoluteFill },
  fill: { flex: 1 },
  // The left of a video is on the left in every language.
  frame: { position: 'absolute', ...cardCorners, overflow: 'hidden', direction: 'ltr' },
  video: { position: 'absolute' },
  around: { position: 'absolute', pointerEvents: 'none' },
  // Clear of the time above a handle that is dragged.
  hint: { position: 'absolute', bottom: spacing[6], alignSelf: 'center', maxWidth: '92%', paddingVertical: 6 },
  words: { textAlign: 'center' },
  controls: { paddingHorizontal: spacing[4], paddingTop: spacing[3], gap: spacing[2] },
});
