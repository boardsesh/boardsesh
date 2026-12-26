import { useMemo, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { PostHogMaskView } from 'posthog-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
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
import { usePageTop } from './use-page-top';

const UPRIGHT = 9 / 16;
/** Room around the frame in which the rest of the video shows, where that is asked for. */
const AROUND = 0.78;
/** One tap on an arrow, in points of the frame, and on + or −. */
const STEP = 8;
const ZOOM_STEP = 1.06;

export type CropViewProps = {
  /** Width over height of the clip. */
  aspect: number;
  /** Whether what falls outside shows too, darker, around a smaller frame. */
  showsRest: boolean;
  first: VideoCrop;
  /** The video. It fills whatever it is put in. */
  children: ReactNode;
  onCancel: () => void;
  onDone: (crop: VideoCrop) => void;
};

/** Which part of a video goes up. It always fills 9:16, so there are never any bars. */
export function CropView({ aspect, showsRest, first, children, onCancel, onDone }: CropViewProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { bottom } = useSafeAreaInsets();
  const paddingTop = usePageTop();
  const { stage, measure } = useStageSize();
  // A button that is held down goes faster than React draws.
  const latest = useRef(first);
  const [crop, setCrop] = useState(first);
  const take = useMemo(
    () => (next: VideoCrop) => {
      latest.current = next;
      setCrop(next);
    },
    [],
  );
  const frame = useMemo(() => {
    const room = stage ?? { width: 0, height: 0 };
    const share = showsRest ? AROUND : 1;
    const fitted = fitInside({ width: room.width * share, height: room.height * share }, UPRIGHT);
    return {
      ...fitted,
      left: (room.width - fitted.width) / 2,
      top: (room.height - fitted.height) / 2,
    };
  }, [stage, showsRest]);
  const { shown, gesture } = useCropGesture({ frame, aspect, isEnabled: stage !== null, crop, onCrop: take });
  const videoStyle = useAnimatedStyle(() => ({ ...fillFrame(frame, aspect, shown.value) }));
  const step = (x: number, y: number, zoom = 1) => take(cropAfter(frame, aspect, latest.current, { x, y }, zoom));

  return (
    <View style={[styles.page, { paddingTop, paddingBottom: Math.max(bottom, spacing[2]) }]}>
      <SheetTopBar
        title={t('crop.title')}
        leading={{ kind: 'cancel', onPress: onCancel }}
        trailing={{
          kind: 'confirm',
          label: common('actions.done'),
          prominent: true,
          onPress: () => onDone(latest.current),
        }}
      />
      <GestureDetector gesture={gesture}>
        <View style={[styles.stage, showsRest ? null : styles.inset]} onLayout={measure} testID="crop-stage">
          {stage ? (
            <PostHogMaskView style={StyleSheet.absoluteFill}>
              <View style={[styles.frame, frame, showsRest ? null : styles.cut]}>
                <Animated.View style={[styles.video, videoStyle]}>{children}</Animated.View>
              </View>
              {showsRest ? <Outside frame={frame} stage={stage} /> : null}
            </PostHogMaskView>
          ) : null}
        </View>
      </GestureDetector>
      <ReadableColumn style={styles.controls}>
        <CompareText variant="footnote" color={storyColors.secondaryLabel} style={styles.hint}>
          {t('crop.hint')}
        </CompareText>
        <View style={styles.buttons}>
          <View style={styles.group}>
            <HoldButton icon="arrow.left" label={t('editor.focus.left')} onStep={() => step(STEP, 0)} />
            <HoldButton icon="arrow.up" label={t('editor.focus.up')} onStep={() => step(0, STEP)} />
            <HoldButton icon="arrow.down" label={t('editor.focus.down')} onStep={() => step(0, -STEP)} />
            <HoldButton icon="arrow.right" label={t('editor.focus.right')} onStep={() => step(-STEP, 0)} />
          </View>
          <View style={styles.group}>
            <HoldButton icon="minus" label={t('crop.wider')} onStep={() => step(0, 0, 1 / ZOOM_STEP)} />
            <HoldButton icon="plus" label={t('crop.closer')} onStep={() => step(0, 0, ZOOM_STEP)} />
          </View>
        </View>
      </ReadableColumn>
    </View>
  );
}

type OutsideProps = { frame: ReturnType<typeof fitInside>; stage: { width: number; height: number } };

/** Four dark sides around the frame, and its edge. Everything under them stays in place. */
function Outside({ frame, stage }: OutsideProps) {
  const { left, top, width, height } = frame;
  return (
    <View style={styles.outside}>
      <View style={[styles.dim, { left: 0, right: 0, top: 0, height: top }]} />
      <View style={[styles.dim, { left: 0, right: 0, top: top + height, bottom: 0 }]} />
      <View style={[styles.dim, { left: 0, width: left, top, height }]} />
      <View style={[styles.dim, { left: left + width, width: stage.width - left - width, top, height }]} />
      <View style={[styles.edge, frame]} />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: storyColors.ground },
  stage: { flex: 1, marginTop: spacing[1], overflow: 'hidden' },
  inset: { marginHorizontal: spacing[4] },
  frame: { position: 'absolute' },
  cut: { ...cardCorners, overflow: 'hidden' },
  video: { position: 'absolute' },
  outside: { ...StyleSheet.absoluteFill, pointerEvents: 'none' },
  dim: { position: 'absolute', backgroundColor: 'rgba(0, 0, 0, 0.62)' },
  edge: { position: 'absolute', borderWidth: 2, borderColor: storyColors.progress },
  controls: { paddingHorizontal: spacing[4], paddingTop: spacing[3], gap: spacing[2] },
  hint: { textAlign: 'center' },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: spacing[2] },
  group: { flexDirection: 'row', borderRadius: 22, backgroundColor: storyColors.chromeFill },
});
