import { StyleSheet, View } from 'react-native';
import type { Archive } from '../../lib/attempts/use-archive';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { Text } from '../Text';
import { useFindVideos } from './use-find-videos';

/** At the top of a list with videos from another phone, so nobody has to find 300 of them one by one. */
export function FindVideos({ archive }: { archive: Archive }) {
  const { systemColors } = useTheme();
  const { count, busy, title, detail, action, find } = useFindVideos(archive);
  if (!count) {
    return null;
  }
  return (
    <View style={[styles.card, { backgroundColor: systemColors.secondaryBackground }]}>
      <Text variant="subheadline" color={systemColors.label}>
        {title}
      </Text>
      <Text variant="footnote" color={systemColors.secondaryLabel}>
        {detail}
      </Text>
      {action ? (
        <View style={styles.action}>
          <Button title={action} variant="tonal" loading={busy} disabled={busy} onPress={find} testID="find-videos" />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing[2], padding: spacing[3], borderRadius: borderRadius.lg },
  action: { flexDirection: 'row', justifyContent: 'flex-end' },
});
