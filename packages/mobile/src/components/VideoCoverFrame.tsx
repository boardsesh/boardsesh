import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AlwaysDark } from '../providers/theme-provider';
import { ReadableColumn } from './ReadableColumn';
import { SheetTopBar } from './SheetTopBar';
import { storyColors } from './story-player/story-palette';

type FrameProps = {
  title: string;
  onClose: () => void;
  /** Behind the bar, when the screen has more there than its ground. */
  backdrop?: ReactNode;
};

/**
 * The bar and the ground of a video screen whose code is still loading, so the screen slides up as itself and can
 * be closed at once. The real screen then draws the same bar in the same place.
 */
export function VideoCoverFrame({ title, onClose, backdrop }: FrameProps) {
  const { top } = useSafeAreaInsets();
  return (
    <AlwaysDark>
      <View style={[styles.frame, { paddingTop: top }]} testID="video-cover-frame">
        {backdrop}
        <ReadableColumn>
          <SheetTopBar title={title} leading={{ kind: 'close', onPress: onClose }} />
        </ReadableColumn>
      </View>
    </AlwaysDark>
  );
}

const styles = StyleSheet.create({ frame: { flex: 1, backgroundColor: storyColors.ground } });
