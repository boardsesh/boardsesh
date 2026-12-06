import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '../Text';
import type { TextVariant } from '../../theme/typography';
import type { DiscoverMutedLine } from '../../lib/discover/discover-hub-model';

/**
 * A Discover card's muted line, "V4–V6 · DynoKing". The grade never shrinks
 * (a V-grade always shows its number); only what follows it is shortened.
 */
export const DiscoverMutedLineText = memo(function DiscoverMutedLineText({
  line,
  variant = 'caption1',
}: {
  line: DiscoverMutedLine;
  variant?: TextVariant;
}) {
  const { grade, detail } = line;
  if (!grade && !detail) return null;
  return (
    <View style={styles.row} accessible={false} importantForAccessibility="no-hide-descendants">
      {grade ? (
        <Text variant={variant} tone="secondary" numberOfLines={1} style={styles.grade}>
          {grade}
        </Text>
      ) : null}
      {detail ? (
        <Text variant={variant} tone="secondary" numberOfLines={1} style={styles.detail}>
          {grade ? ` · ${detail}` : detail}
        </Text>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'baseline', minWidth: 0 },
  grade: { flexShrink: 0 },
  detail: { flexShrink: 1, minWidth: 0 },
});
