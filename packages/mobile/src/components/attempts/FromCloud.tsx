import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { announceQueued } from '../../lib/announce-queued';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { Text } from '../Text';

export type CloudProgress = { fraction: number; stop: () => void };

/**
 * How far it is, for as long as it takes. `fraction` is null while others go first. Read out once: words that read
 * themselves out would say every percentage.
 */
export function useFetchingWords(fraction: number | null) {
  const { t } = useTranslation('video');
  const spoken = t('linked.fetchingSpoken');
  useEffect(() => announceQueued(spoken), [spoken]);
  return fraction === null ? t('cloud.waiting') : t('linked.fetching', { percent: Math.floor(fraction * 100) });
}

/** While the phone fetches a video of the climber from their iCloud. */
export function FromCloud({
  fraction,
  stop,
  color,
}: Pick<CloudProgress, 'stop'> & { fraction: number | null; color?: string }) {
  const { t: common } = useTranslation('common');
  const words = useFetchingWords(fraction);
  return (
    <View style={styles.row}>
      <Text variant="subheadline" color={color} style={styles.words}>
        {words}
      </Text>
      <Button title={common('actions.cancel')} variant="tonal" onPress={stop} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { alignItems: 'center', justifyContent: 'center', gap: spacing[2], padding: spacing[3] },
  words: { textAlign: 'center', fontVariant: ['tabular-nums'] },
});
