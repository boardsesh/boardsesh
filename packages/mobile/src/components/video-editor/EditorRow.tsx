import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { CompareText } from '../video-compare/CompareText';
import { STRIP_HEIGHT } from '../video-compare/StripStills';

type EditorRowProps = {
  children: ReactNode;
  /** Stays in sight at the start or at the end while the rest scrolls. */
  before?: ReactNode;
  after?: ReactNode;
  /** The name of what is picked here, when the row is a choice. */
  choiceOf?: string;
};

/** One of the two rows under the video. Always this high, so the video keeps its size on every tab. */
export function EditorRow({ children, before, after, choiceOf }: EditorRowProps) {
  return (
    <View style={styles.row}>
      {before}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        // The first tap on a chip counts, also with something still scrolling.
        keyboardShouldPersistTaps="handled"
        style={styles.scroll}
        contentContainerStyle={styles.content}
        accessibilityRole={choiceOf === undefined ? undefined : 'radiogroup'}
        accessibilityLabel={choiceOf}
      >
        {children}
      </ScrollView>
      {after}
    </View>
  );
}

/** The same row with words in it, for when there is nothing to press. */
export function EditorHint({ children, after }: { children: string; after?: ReactNode }) {
  return (
    <View style={styles.row}>
      <CompareText
        variant="footnote"
        color={storyColors.secondaryLabel}
        numberOfLines={2}
        adjustsFontSizeToFit
        style={styles.scroll}
      >
        {children}
      </CompareText>
      {after}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { height: STRIP_HEIGHT, flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  scroll: { flex: 1 },
  content: { alignItems: 'center', gap: spacing[2] },
});
