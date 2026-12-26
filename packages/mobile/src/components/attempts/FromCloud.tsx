import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { Text } from '../Text';

export type CloudProgress = { fraction: number; stop: () => void };

/** While the phone fetches a video of the climber from their iCloud. */
export function FromCloud({ fraction, stop, color }: CloudProgress & { color?: string }) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  return (
    <View style={styles.row}>
      <Text variant="subheadline" color={color} style={styles.words}>
        {t('linked.fetching', { percent: Math.floor(fraction * 100) })}
      </Text>
      <Button title={common('actions.cancel')} variant="tonal" onPress={stop} />
    </View>
  );
}

/** A video that is only in iCloud. Fetching it can cost mobile data, so the climber asks for it. */
export function InCloud({ fetch, color }: { fetch: () => void; color?: string }) {
  const { t } = useTranslation('video');
  return (
    <View style={styles.row}>
      <Text variant="body" color={color} style={styles.words}>
        {t('linked.inCloud')}
      </Text>
      <Button title={t('linked.fetch')} variant="tonal" onPress={fetch} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { alignItems: 'center', justifyContent: 'center', gap: spacing[2], padding: spacing[3] },
  words: { textAlign: 'center', fontVariant: ['tabular-nums'] },
});
