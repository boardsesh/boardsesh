import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { PostHogMaskView } from 'posthog-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import type { VideoLayout } from '@boardsesh/video-edit';
import type { VideoCrop } from '../../lib/video-compare/comparison';
import { cardCorners, spacing } from '../../theme/tokens';
import { ReadableColumn } from '../ReadableColumn';
import { SheetTopBar } from '../SheetTopBar';
import { storyColors } from '../story-player/story-palette';
import { CompareText } from '../video-compare/CompareText';
import { HoldButton } from '../video-compare/HoldButton';
import { cropAfter, fillFrame, fitInside } from '../video-compare/stage-layout';
import { useCropGesture } from '../video-compare/use-crop-gesture';
import { useStageSize } from '../video-compare/use-stage-size';
import { toCrop, toLayout } from './crop-layout';
import { usePageTop } from './use-page-top';

const UPRIGHT = 9 / 16;
/** One tap on an arrow, in points of the frame, and on + or −. */
const STEP = 8;
const ZOOM_STEP = 1.06;
/** Closer to an edge than this is at the edge. */
const AT_THE_EDGE = 0.5;

export type CropViewProps = {
  /** Width over height of the clip. */
  aspect: number;
  first: VideoLayout;
  /** How far this clip goes in on this phone. At 1 it only moves. */
  mostZoom: number;
  /** The video. It fills whatever it is put in. */
  children: ReactNode;
  /** In place of a video that isn't there yet, or never will be. */
  notice?: ReactNode;
  /** Unless there is more to do here than crop. */
  title?: string;
  /** All of the clip in the frame, with bars. Only Instagram gets that, and there is nothing to crop then. */
  showsAll?: boolean;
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

/** Which part of a video goes up. On Boardsesh it always fills 9:16, and only that shows. */
export function CropView({
  aspect,
  first,
  mostZoom,
  children,
  notice,
  title,
  showsAll = false,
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
  // A button that is held down goes faster than React draws.
  const latest = useRef(start);
  const [crop, setCrop] = useState(start);
  const take = useCallback(
    (next: VideoCrop) => {
      latest.current = next;
      setCrop(next);
      onMoved?.();
    },
    [onMoved],
  );
  const isStill = showsAll || !canCrop;
  const frame = useMemo(() => fitInside(stage ?? { width: 0, height: 0 }, UPRIGHT), [stage]);
  const { shown, gesture } = useCropGesture({
    frame,
    aspect,
    isEnabled: stage !== null && !isStill,
    crop,
    mostZoom,
    onCrop: take,
  });
  const videoStyle = useAnimatedStyle(() => ({
    ...(showsAll ? fitInside(frame, aspect) : fillFrame(frame, aspect, shown.value)),
  }));
  const step = (x: number, y: number, zoom = 1) => {
    take(cropAfter(frame, aspect, latest.current, { x, y }, zoom, mostZoom));
    if (zoom !== 1) {
      const percent = Math.round(latest.current.zoom * 100);
      AccessibilityInfo.announceForAccessibility(t('compare.fadeValue', { percent }));
    }
  };
  const canZoom = mostZoom > 1;
  const hint = canZoom ? t('crop.hint') : t('crop.hintMove');
  const video = fillFrame(frame, aspect, crop);
  const hidden = {
    left: -video.left,
    up: -video.top,
    right: video.width + video.left - frame.width,
    down: video.height + video.top - frame.height,
  };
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
      <GestureDetector gesture={gesture}>
        <View style={styles.stage} onLayout={measure} testID="crop-stage">
          {stage ? (
            <PostHogMaskView style={StyleSheet.absoluteFill}>
              <View style={[styles.frame, frame]}>
                <Animated.View style={[styles.video, videoStyle]}>{children}</Animated.View>
                {notice}
              </View>
            </PostHogMaskView>
          ) : null}
        </View>
      </GestureDetector>
      <ReadableColumn style={styles.controls}>
        {tools}
        {canCrop ? (
          <>
            <CompareText variant="footnote" color={storyColors.secondaryLabel} style={styles.hint}>
              {showsAll ? t('editor.allShows') : hint}
            </CompareText>
            <View style={[styles.buttons, canZoom ? null : styles.onlyMove]}>
              <View style={styles.group}>
                <HoldButton
                  icon="arrow.left"
                  label={t('editor.focus.left')}
                  onStep={() => step(STEP, 0)}
                  disabled={showsAll || hidden.left < AT_THE_EDGE}
                />
                <HoldButton
                  icon="arrow.up"
                  label={t('editor.focus.up')}
                  onStep={() => step(0, STEP)}
                  disabled={showsAll || hidden.up < AT_THE_EDGE}
                />
                <HoldButton
                  icon="arrow.down"
                  label={t('editor.focus.down')}
                  onStep={() => step(0, -STEP)}
                  disabled={showsAll || hidden.down < AT_THE_EDGE}
                />
                <HoldButton
                  icon="arrow.right"
                  label={t('editor.focus.right')}
                  onStep={() => step(-STEP, 0)}
                  disabled={showsAll || hidden.right < AT_THE_EDGE}
                />
              </View>
              {canZoom ? (
                <View style={styles.group}>
                  <HoldButton
                    icon="minus"
                    label={t('crop.wider')}
                    onStep={() => step(0, 0, 1 / ZOOM_STEP)}
                    disabled={showsAll || crop.zoom <= 1}
                  />
                  <HoldButton
                    icon="plus"
                    label={t('crop.closer')}
                    onStep={() => step(0, 0, ZOOM_STEP)}
                    disabled={showsAll || crop.zoom >= mostZoom}
                  />
                </View>
              ) : null}
            </View>
          </>
        ) : null}
      </ReadableColumn>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: storyColors.ground },
  stage: { flex: 1, marginTop: spacing[1], marginHorizontal: spacing[4] },
  frame: { position: 'absolute', ...cardCorners, overflow: 'hidden', backgroundColor: '#000000' },
  video: { position: 'absolute' },
  controls: { paddingHorizontal: spacing[4], paddingTop: spacing[3], gap: spacing[2] },
  hint: { textAlign: 'center' },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: spacing[2] },
  onlyMove: { justifyContent: 'center' },
  group: { flexDirection: 'row', borderRadius: 22, backgroundColor: storyColors.chromeFill },
});
