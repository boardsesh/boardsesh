import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { spacing } from '../../theme/tokens';
import { InsetGroupedCell } from '../InsetGroupedCell';
import { Text } from '../Text';
import { TextAction } from '../TextAction';

/** One thing to say about an import that goes on by itself, with what can be done about it. */
export type ImportStatusLine = { text: string; action?: { label: string; onPress: () => void } };

/**
 * Under the list of Your videos. These lines come and go by themselves, so they never sit above rows: the list gets
 * shorter from the bottom and nothing moves under a finger.
 */
export function ImportStatusLines({ lines }: { lines: readonly ImportStatusLine[] }) {
  const { bottom } = useSafeAreaInsets();
  if (!lines.length) {
    return null;
  }
  return (
    <View style={[styles.around, { paddingBottom: bottom + spacing[2] }]}>
      <InsetGroupedCell position="only">
        <View style={styles.lines}>
          {lines.map(({ text, action }) => (
            <View key={text} style={styles.line}>
              <Text variant="subheadline" numeric accessibilityLiveRegion="polite" style={styles.words}>
                {text}
              </Text>
              {action ? <TextAction label={action.label} onPress={action.onPress} /> : null}
            </View>
          ))}
        </View>
      </InsetGroupedCell>
    </View>
  );
}

const styles = StyleSheet.create({
  around: { paddingTop: spacing[2] },
  lines: { padding: spacing[4], gap: spacing[3] },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  words: { flex: 1 },
});
