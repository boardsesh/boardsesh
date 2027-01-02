import { View, StyleSheet } from 'react-native';
import { SectionHeaderText } from '../SectionHeaderText';
import { spacing } from '../../theme/tokens';

/**
 * Sticky-style section label for the grouped sessions feed (Today / This week /
 * Earlier). Same type as `SectionHeader`, with the card-aligned
 * horizontal inset the feed uses.
 */
export function FeedSectionLabel({ label }: { label: string }) {
  return (
    <View style={styles.container}>
      <SectionHeaderText>{label}</SectionHeaderText>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    maxWidth: 672,
    alignSelf: 'center',
    paddingHorizontal: spacing[4],
    paddingTop: spacing[5],
    paddingBottom: spacing[1],
  },
});
