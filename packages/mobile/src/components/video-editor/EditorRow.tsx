import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { spacing } from '../../theme/tokens';
import { STRIP_HEIGHT } from '../video-compare/StripStills';

type EditorRowProps = {
  children: ReactNode;
  /** Stays in sight at the start while the rest scrolls. */
  before?: ReactNode;
  /** The name of what is picked here, when the row is a choice. */
  choiceOf?: string;
};

/** The row under the video. Always this high, so the video keeps its size whatever is in it. */
export function EditorRow({ children, before, choiceOf }: EditorRowProps) {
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
    </View>
  );
}

const styles = StyleSheet.create({
  row: { height: STRIP_HEIGHT, flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  scroll: { flex: 1 },
  content: { alignItems: 'center', gap: spacing[2] },
});
