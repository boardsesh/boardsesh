import { StyleSheet, View } from 'react-native';
import { borderRadius, overlays, spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { COMPARE_TEXT_SCALE } from '../video-compare/compare-styles';
import { CompareText } from '../video-compare/CompareText';
import { overVideo } from './over-video';

/** How far the plate sticks out. To the side that is half of the gap to the rail. */
const PLATE = spacing[1];
/** With the line itself and the plate under it, that is 44 points. All of it is up: under it is Follow. */
const ABOVE = 22;

export type SavedLineProps = {
  words: string;
  /** With a warning in front. Not in red: that is hard to read on the plate as well. */
  isWrong?: boolean;
  /** Where to go from here. A button of its own: a finger on the words is on the video. */
  action: { label: string; onPress: () => void } | null;
};

/** What a tap on Climb later came to. The button goes to the next line where it doesn't fit behind the words. */
export function SavedLine({ words, isWrong = false, action }: SavedLineProps) {
  const said = (
    <>
      <View style={styles.words}>
        <CompareText variant="footnote" color={storyColors.progress} style={overVideo.words}>
          {words}
        </CompareText>
      </View>
      {action ? (
        <PressableSurface
          onPress={action.onPress}
          feedback="opacity"
          hitSlop={{ top: ABOVE, bottom: PLATE, left: spacing[1], right: spacing[3] }}
          accessibilityRole="button"
          accessibilityLabel={action.label}
        >
          <CompareText variant="footnote" emphasized color={storyColors.progress} style={overVideo.words}>
            {action.label}
          </CompareText>
        </PressableSurface>
      ) : null}
    </>
  );
  return (
    <View style={[styles.line, isWrong ? styles.sentence : styles.short, !isWrong && styles.room]}>
      <View style={styles.plate} testID="saved-line-plate" />
      {isWrong ? (
        <>
          <View style={styles.warning}>
            <Icon
              name="warning"
              size={13}
              weight="semibold"
              color={storyColors.progress}
              textVariant="footnote"
              maxFontSizeMultiplier={COMPARE_TEXT_SCALE}
            />
          </View>
          {/* A whole sentence, so the button is under it, and starts where the words do. */}
          <View style={[styles.room, styles.besideWarning]}>{said}</View>
        </>
      ) : (
        said
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  /** No wider than what it says, and the plate with it. */
  line: { alignSelf: 'flex-start', flexDirection: 'row', pointerEvents: 'box-none' },
  /** As tall as the button's touch, around the button: Android hears nothing outside the box that a button is in. */
  room: { paddingTop: ABOVE, paddingBottom: PLATE },
  short: { flexWrap: 'wrap', alignItems: 'center', columnGap: spacing[2] },
  sentence: { gap: spacing[1] },
  besideWarning: { flexShrink: 1, alignItems: 'flex-start', pointerEvents: 'box-none' },
  /**
   * Around the words and the button, and not the room for a finger. The fade is too weak up here to read on. On
   * this alone, white is 5.7:1 over a white wall.
   */
  plate: {
    position: 'absolute',
    top: ABOVE - PLATE,
    bottom: 0,
    left: -PLATE,
    right: -PLATE,
    borderRadius: borderRadius.md,
    borderCurve: 'continuous',
    backgroundColor: overlays.scrim,
    pointerEvents: 'none',
  },
  words: { flexShrink: 1, pointerEvents: 'none' },
  /** Next to the first line of the words, with the shadow that they have. */
  warning: {
    paddingTop: ABOVE + 2,
    pointerEvents: 'none',
    shadowColor: '#000',
    shadowOpacity: 0.6,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 0 },
  },
});
