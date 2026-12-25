import { StyleSheet, View } from 'react-native';
import { spacing } from '../../theme/tokens';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { CompareText } from '../video-compare/CompareText';
import { overVideo } from './over-video';
import { UNDER_NAMES } from './page-layout';

/** Up to the words of the climb. With the line itself and what is under the names, that is 44 points. */
const ABOVE = 7;

export type SavedLineProps = {
  words: string;
  isWrong?: boolean;
  /** Where to go from here. A button of its own: a finger on the words is on the video. */
  action: { label: string; onPress: () => void } | null;
};

/** What a tap on Climb later came to. The button goes to the next line where it doesn't fit behind the words. */
export function SavedLine({ words, isWrong = false, action }: SavedLineProps) {
  return (
    <View style={styles.line}>
      <View style={styles.words}>
        <CompareText
          variant="footnote"
          color={isWrong ? storyColors.error : storyColors.progress}
          style={overVideo.words}
        >
          {action ? `${words} ·` : words}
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
            {action.label}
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
  words: { flexShrink: 1, pointerEvents: 'none' },
});
