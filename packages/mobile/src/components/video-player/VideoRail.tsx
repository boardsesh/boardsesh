import type { ReactNode, Ref } from 'react';
import { StyleSheet, View, type ViewInstance } from 'react-native';
import { formatCount } from '../../lib/format-climb-stats';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { LargeContentViewer } from '../LargeContentViewer';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { overVideo } from './over-video';

export type RailButton = {
  key: string;
  icon: IconName;
  /** The word below, unless there is something to count. */
  label: string;
  /** Shown short, "1.2k". */
  count?: number;
  /** What a screen reader says, when the word and the whole number are not enough. */
  spoken?: string;
  onPress: () => void;
  /** Only for what can be on or off. On is red. */
  selected?: boolean;
  /** To send a screen reader back to it. */
  ref?: Ref<ViewInstance>;
};

const inFull = (label: string, count?: number) => (count === undefined ? label : `${label}, ${count}`);

/** The buttons down the side of the video, the climb's picture last. */
export function VideoRail({ buttons, children }: { buttons: readonly RailButton[]; children?: ReactNode }) {
  return (
    <View style={styles.rail}>
      {buttons.map(({ key, icon, label, count, spoken, onPress, selected, ref }) => (
        <PressableSurface
          key={key}
          ref={ref}
          onPress={onPress}
          feedback="opacity"
          accessibilityRole="button"
          accessibilityLabel={spoken ?? inFull(label, count)}
          accessibilityState={{ selected }}
          style={styles.slot}
        >
          <LargeContentViewer title={inFull(label, count)} onActivate={onPress} style={styles.inSlot}>
            <View style={styles.glyph}>
              <Icon
                name={icon}
                size={28}
                weight="medium"
                color={selected ? storyColors.error : storyColors.progress}
                maxFontSizeMultiplier={1}
              />
            </View>
            <Text
              variant="caption1"
              emphasized
              color={storyColors.progress}
              style={overVideo.words}
              numberOfLines={1}
              adjustsFontSizeToFit
              maxFontSizeMultiplier={1.2}
            >
              {count === undefined ? label : formatCount(count)}
            </Text>
          </LargeContentViewer>
        </PressableSurface>
      ))}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  /** A finger between the buttons is on the video. */
  rail: { alignItems: 'center', gap: spacing[1], pointerEvents: 'box-none' },
  slot: { width: '100%', minHeight: 56, alignItems: 'center', justifyContent: 'center' },
  inSlot: { alignItems: 'center', gap: 2, maxWidth: '100%' },
  /** White on a white wall needs something behind it. */
  glyph: { shadowColor: '#000', shadowOpacity: 0.6, shadowRadius: 4, shadowOffset: { width: 0, height: 0 } },
});
