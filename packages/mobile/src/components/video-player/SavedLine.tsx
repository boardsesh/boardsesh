import { StyleSheet, View } from 'react-native';
import { borderRadius, spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { COMPARE_TEXT_SCALE } from '../video-compare/compare-styles';
import { CompareText } from '../video-compare/CompareText';
import { overVideo } from './over-video';
import { UNDER_NAMES } from './page-layout';

/** Up to the words of the climb. With the line itself and what is under the names, that is 44 points. */
const ABOVE = 7;
/** How far the plate sticks out. The gap to the climb above, and half of the one to the rail. */
const PLATE = spacing[1];

export type SavedLineProps = {
  words: string;
  /** On a dark plate, with a warning in front. Not in red: over a bright wall that is the hardest colour to read. */
  isWrong?: boolean;
  /** Where to go from here. A button of its own: a finger on the words is on the video. */
  action: { label: string; onPress: () => void } | null;
};

/** What a tap on Climb later came to. The button goes to the next line where it doesn't fit behind the words. */
export function SavedLine({ words, isWrong = false, action }: SavedLineProps) {
  return (
    <View style={[styles.line, isWrong && styles.snug]}>
      {isWrong ? <View style={[styles.plate, overVideo.circle]} testID="saved-line-plate" /> : null}
      <View style={styles.words}>
        {isWrong ? (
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
        ) : null}
        <CompareText variant="footnote" color={storyColors.progress} style={[overVideo.words, styles.shrinks]}>
          {words}
        </CompareText>
      </View>
      {action ? (
        <PressableSurface
          onPress={action.onPress}
          feedback="opacity"
          hitSlop={{ top: ABOVE, bottom: UNDER_NAMES, left: spacing[1], right: spacing[3] }}
          accessibilityRole="button"
          accessibilityLabel={action.label}
        >
          <CompareText variant="footnote" emphasized color={storyColors.progress} style={overVideo.words}>
            {/* The dot goes with the button to the next line. After a problem, which is a whole sentence, there is none. */}
            {isWrong ? action.label : `· ${action.label}`}
          </CompareText>
        </PressableSurface>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // As large as the button's touch, or Android would not hear the rest of it, and no taller on the page.
  line: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: spacing[1],
    marginTop: -ABOVE,
    paddingTop: ABOVE,
    marginBottom: -UNDER_NAMES,
    paddingBottom: UNDER_NAMES,
    pointerEvents: 'box-none',
  },
  /** No wider than what it says, and the plate with it. */
  snug: { alignSelf: 'flex-start' },
  /** Around the words and the button, and not the room for a finger. It takes no room, so nothing moves for it. */
  plate: {
    position: 'absolute',
    top: ABOVE - PLATE,
    bottom: UNDER_NAMES - PLATE,
    left: -PLATE,
    right: -PLATE,
    borderRadius: borderRadius.md,
    borderCurve: 'continuous',
    pointerEvents: 'none',
  },
  words: { flexShrink: 1, flexDirection: 'row', gap: spacing[1], pointerEvents: 'none' },
  /** Next to the first line of the words, with the shadow that they have. */
  warning: {
    paddingTop: 2,
    shadowColor: '#000',
    shadowOpacity: 0.6,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 0 },
  },
  shrinks: { flexShrink: 1 },
});
