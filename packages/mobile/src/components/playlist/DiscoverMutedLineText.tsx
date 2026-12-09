import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '../Text';
import type { TextVariant } from '../../theme/typography';
import type { DiscoverMutedLine } from '../../lib/discover/discover-hub-model';

/**
 * A Discover card's muted line, "V4–V6 · DynoKing". The grade never shrinks
 * and is never cut (a V-grade always shows its number): alone, it wraps; beside
 * a detail, only the detail is shortened. A card that knows the detail would be
 * cut leaves it out with `showDetail={false}` (#8406).
 */
export const DiscoverMutedLineText = memo(function DiscoverMutedLineText({
  line,
  variant = 'caption1',
  showDetail = true,
}: {
  line: DiscoverMutedLine;
  variant?: TextVariant;
  showDetail?: boolean;
}) {
  const { grade } = line;
  const detail = showDetail ? line.detail : null;
  if (!grade && !detail) {
    return null;
  }
  if (grade && !detail) {
    return (
      <Text variant={variant} tone="secondary" accessible={false} importantForAccessibility="no">
        {grade}
      </Text>
    );
  }
  return (
    <View style={styles.row} accessible={false} importantForAccessibility="no-hide-descendants">
      {grade ? (
        <Text variant={variant} tone="secondary" numberOfLines={1} style={styles.grade}>
          {grade}
        </Text>
      ) : null}
      <Text variant={variant} tone="secondary" numberOfLines={1} style={styles.detail}>
        {grade ? ` · ${detail}` : detail}
      </Text>
    </View>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'baseline', minWidth: 0 },
  grade: { flexShrink: 0 },
  detail: { flexShrink: 1, minWidth: 0 },
});
