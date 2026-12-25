import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import type { StickerPlace } from '@boardsesh/video-edit';
import { storyColors } from '../story-player/story-palette';
import type { StickerStage } from './PlacedSticker';
import { cornerOf, OUTLINE_GAP, perDesignPoint } from './sticker-geometry';

const LINE = 2;
const CORNER = 20;

type StickerOutlineProps = {
  id: string;
  /** For the first drawing. After that the fingers are ahead. */
  place: StickerPlace;
  stage: StickerStage;
};

/**
 * Around the chosen sticker, with the corner that sizes and turns it. It stays outside the sticker, so
 * nothing is drawn over the climb. A screen reader and the buttons under the video do the same.
 */
export const StickerOutline = memo(function StickerOutline({ id, place, stage }: StickerOutlineProps) {
  const { frame, laid, sizes } = stage;
  const line = useAnimatedStyle(() => {
    const { x, y, scale, turn } = laid.value.find((each) => each.id === id)?.place ?? place;
    const { width, height } = sizes.value[id] ?? { width: 0, height: 0 };
    const grown = scale * perDesignPoint(frame);
    const outer = { width: width * grown + 2 * OUTLINE_GAP, height: height * grown + 2 * OUTLINE_GAP };
    return {
      ...outer,
      opacity: width > 0 ? 1 : 0,
      transform: [
        { translateX: x * frame.width - outer.width / 2 },
        { translateY: y * frame.height - outer.height / 2 },
        { rotate: `${turn}deg` },
      ],
    };
  });
  const corner = useAnimatedStyle(() => {
    const at = laid.value.find((each) => each.id === id)?.place ?? place;
    const size = sizes.value[id];
    const { x, y } = size ? cornerOf(frame, at, size) : { x: 0, y: 0 };
    return { opacity: size ? 1 : 0, transform: [{ translateX: x - CORNER / 2 }, { translateY: y - CORNER / 2 }] };
  });
  return (
    <View
      style={StyleSheet.absoluteFill}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID="sticker-outline"
    >
      <Animated.View style={[styles.line, line]} />
      <Animated.View style={[styles.corner, corner]} />
    </View>
  );
});

const styles = StyleSheet.create({
  line: {
    position: 'absolute',
    left: 0,
    top: 0,
    borderWidth: LINE,
    borderStyle: 'dashed',
    borderColor: storyColors.progress,
    borderRadius: 10,
  },
  corner: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: CORNER,
    height: CORNER,
    borderRadius: CORNER / 2,
    backgroundColor: storyColors.progress,
    boxShadow: '0 0 4px rgba(0, 0, 0, 0.5)',
  },
});
