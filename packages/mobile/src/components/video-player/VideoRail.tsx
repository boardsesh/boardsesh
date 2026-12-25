import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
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
  /** The word below, unless there is something to count. A screen reader always gets the word. */
  label: string;
  count?: number;
  onPress: () => void;
  /** Only for what can be on or off. */
  selected?: boolean;
  /** For a screen reader, where the word below is not enough. */
  spoken?: string;
  hint?: string;
  /** Filled, with a little room above it. Violet until it is on, then quiet. For one button. */
  prominent?: boolean;
};

/** The buttons down the side of the video, the climb's picture last. */
export function VideoRail({ buttons, children }: { buttons: readonly RailButton[]; children?: ReactNode }) {
  return (
    <View style={styles.rail}>
      {buttons.map(({ key, icon, label, count, onPress, selected, spoken, hint, prominent }) => (
        <PressableSurface
          key={key}
          onPress={onPress}
          feedback="opacity"
          accessibilityRole="button"
          accessibilityLabel={spoken ?? label}
          accessibilityHint={hint}
          accessibilityValue={count === undefined ? undefined : { text: String(count) }}
          accessibilityState={{ selected }}
          style={[styles.slot, prominent && styles.apart]}
        >
          <LargeContentViewer title={label} onActivate={onPress} style={styles.inSlot}>
            <View
              style={[
                prominent && styles.circle,
                prominent && (selected ? overVideo.circle : styles.filled),
                !(prominent && selected) && styles.glyph,
              ]}
            >
              <Icon
                name={icon}
                size={prominent ? 22 : 28}
                weight="medium"
                color={storyColors.progress}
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
              {count === undefined ? label : String(count)}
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
  apart: { marginTop: spacing[2] },
  circle: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  filled: { backgroundColor: storyColors.fill },
  slot: { width: '100%', minHeight: 56, alignItems: 'center', justifyContent: 'center' },
  inSlot: { alignItems: 'center', gap: 2, maxWidth: '100%' },
  /** White on a white wall needs something behind it. */
  glyph: { shadowColor: '#000', shadowOpacity: 0.6, shadowRadius: 4, shadowOffset: { width: 0, height: 0 } },
});
