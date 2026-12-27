import { Fragment, type ReactNode, type Ref } from 'react';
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
  /** A name of more than one word takes a second line, before its letters get too small to read. */
  wraps?: boolean;
  /** Shown short, "1.2k". */
  count?: number;
  /** What a screen reader says, when the word and the whole number are not enough. */
  spoken?: string;
  /** What it is called in ⋯, where the word below is not enough. */
  menuLabel?: string;
  /** For as long as something else has to end first. */
  disabled?: boolean;
  onPress: () => void;
  /** The same from ⋯, where they can't see or hear the button change. Without it ⋯ does `onPress`. */
  onMenuPress?: () => void;
  /** Only for what can be on or off. On is red, unless it is `prominent`. */
  selected?: boolean;
  /** For a screen reader, after `spoken`. */
  hint?: string;
  /** Filled, with a little room above it. Violet until it is on, then quiet. For one button. */
  prominent?: boolean;
  /** To send a screen reader back to it. */
  ref?: Ref<ViewInstance>;
};

/** The climb: a picture, and not a glyph with a word. */
export type RailPicture = { key: string; picture: ReactNode };

const inFull = (label: string, count?: number) => (count === undefined ? label : `${label}, ${count}`);

function GlyphButton({ button }: { button: RailButton }) {
  const {
    icon,
    label,
    count,
    spoken,
    hint,
    onPress,
    selected,
    disabled,
    prominent = false,
    wraps = false,
    ref,
  } = button;
  return (
    <PressableSurface
      ref={ref}
      onPress={onPress}
      disabled={disabled}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={spoken ?? inFull(label, count)}
      accessibilityHint={hint}
      accessibilityState={{ selected }}
      style={[styles.slot, prominent && styles.apart]}
    >
      <LargeContentViewer
        title={inFull(label, count)}
        onActivate={disabled ? undefined : onPress}
        style={styles.inSlot}
      >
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
            color={selected && !prominent ? storyColors.error : storyColors.progress}
            maxFontSizeMultiplier={1}
          />
        </View>
        <Text
          variant="caption1"
          emphasized
          color={storyColors.progress}
          style={[overVideo.words, styles.word]}
          numberOfLines={wraps && label.includes(' ') ? 2 : 1}
          adjustsFontSizeToFit
          maxFontSizeMultiplier={1.2}
        >
          {count === undefined ? label : formatCount(count)}
        </Text>
      </LargeContentViewer>
    </PressableSurface>
  );
}

/** The buttons down the side of the video, from the top. */
export function VideoRail({ buttons }: { buttons: readonly (RailButton | RailPicture)[] }) {
  return (
    <View style={styles.rail}>
      {buttons.map((button) =>
        'picture' in button ? (
          <Fragment key={button.key}>{button.picture}</Fragment>
        ) : (
          <GlyphButton key={button.key} button={button} />
        ),
      )}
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
  word: { textAlign: 'center' },
  /** White on a white wall needs something behind it. */
  glyph: { shadowColor: '#000', shadowOpacity: 0.8, shadowRadius: 5, shadowOffset: { width: 0, height: 0 } },
});
