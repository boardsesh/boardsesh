import { memo, useContext, type ReactNode } from 'react';
import { StyleSheet, View, type ColorValue, type StyleProp, type ViewStyle } from 'react-native';
import { GestureDetector, useTapGesture } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import type { LogVideos } from '../../lib/climb-videos/log-videos';
import { PressableSurface } from '../PressableSurface';
import { LOG_PICTURE, LogVideoPicture } from './LogVideoPicture';
import { RowTapContext, type RowTap } from './row-tap';

/** Wider than the picture, so a thumb that lands beside it still means it. */
const TARGET_WIDTH = 48;
const BESIDE = (TARGET_WIDTH - LOG_PICTURE.width) / 2;

type LogVideoThumbProps = {
  videos: LogVideos;
  edgeColor: ColorValue;
  onOpen: () => void;
  /** Read out where the picture is a button of its own. Inside a row, the row says it. */
  label: string;
  /** The room around it. */
  style?: StyleProp<ViewStyle>;
};

/** The picture of a log's videos. A tap on it opens them. */
export const LogVideoThumb = memo(function LogVideoThumb({
  videos,
  edgeColor,
  onOpen,
  label,
  style,
}: LogVideoThumbProps) {
  const rowTap = useContext(RowTapContext);
  const picture = <LogVideoPicture videos={videos} edgeColor={edgeColor} />;
  if (rowTap) {
    return (
      <InRow rowTap={rowTap} onOpen={onOpen} style={style}>
        {picture}
      </InRow>
    );
  }
  return (
    <PressableSurface
      testID="log-videos-button"
      onPress={onOpen}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[styles.target, style]}
    >
      {picture}
    </PressableSurface>
  );
});

/**
 * Inside a row that listens to taps, a button would not do: on Android the row's tap goes off with it. This is a
 * tap of the same kind that goes first. The row's tap waits for it to fail, and is off once it went off. A swipe or
 * a hold that starts on the picture fails it, so those stay the row's.
 */
function InRow({
  rowTap,
  onOpen,
  style,
  children,
}: {
  rowTap: RowTap;
  onOpen: () => void;
  style: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const tap = useTapGesture({
    block: rowTap,
    // As the row's own tap has them.
    maxDuration: 300,
    maxDistance: 15,
    onActivate: () => {
      'worklet';
      runOnJS(onOpen)();
    },
  });
  return (
    <GestureDetector gesture={tap} touchAction="pan-y">
      {/* Android drops a view that only holds another one, and the gesture with it. */}
      <View testID="log-videos-in-row" collapsable={false} style={[styles.target, style]}>
        {children}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  target: {
    width: TARGET_WIDTH,
    minHeight: LOG_PICTURE.height,
    marginHorizontal: -BESIDE,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
