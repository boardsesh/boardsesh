import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { announceQueued } from '../../lib/announce-queued';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { Text } from '../Text';

export type CloudProgress = { fraction: number; stop: () => void };

/** How far it is, for as long as it takes. Read out once: words that read themselves out would say every percentage. */
export function useFetchingWords(fraction: number) {
  const { t } = useTranslation('video');
  const spoken = t('linked.fetchingSpoken');
  useEffect(() => announceQueued(spoken), [spoken]);
  return t('linked.fetching', { percent: Math.floor(fraction * 100) });
}

/** While the phone fetches a video of the climber from their iCloud. */
export function FromCloud({ fraction, stop, color }: CloudProgress & { color?: string }) {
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

/**
 * A video that is only in iCloud. Fetching it can cost mobile data, so the climber asks for it. `problem`: that was
 * tried, and the button went while it had the focus of a screen reader.
 */
export function InCloud({ fetch, problem, color }: { fetch: () => void; problem?: string | null; color?: string }) {
  const { t } = useTranslation('video');
  const words = problem ?? t('linked.inCloud');
  useEffect(() => {
    if (problem) {
      announceQueued(problem);
    }
  }, [problem]);
  return (
    <View style={styles.row}>
      <Text variant="body" color={color} style={styles.words}>
        {words}
      </Text>
      <Button title={t('linked.fetch')} variant="tonal" onPress={fetch} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { alignItems: 'center', justifyContent: 'center', gap: spacing[2], padding: spacing[3] },
  words: { textAlign: 'center', fontVariant: ['tabular-nums'] },
});
