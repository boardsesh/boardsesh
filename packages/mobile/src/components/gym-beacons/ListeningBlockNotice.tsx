import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { bluetoothBlockedBody } from '../../lib/ble/bluetooth-unavailable-alert';
import type { ListeningBlock } from '../../lib/gym-beacons/use-device-listening';
import { canOpenAppSettings, openAppSettings } from '../../lib/open-app-settings';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { Text } from '../Text';

/** Why the phone can't listen, and the way out of it. */
export function ListeningBlockNotice({ block, onRetry }: { block: ListeningBlock; onRetry: () => void }) {
  const { t } = useTranslation('boards');
  const { t: settings } = useTranslation('settings');
  const words: Record<ListeningBlock, string> = {
    blocked: bluetoothBlockedBody(settings),
    denied: t('mobile.gymBeacons.block.denied'),
    off: t('mobile.bluetooth.unavailable'),
    busy: t('mobile.gymBeacons.block.busy'),
  };
  const needsSettings = block === 'blocked' && canOpenAppSettings();
  return (
    <View style={styles.notice}>
      <Text variant="subheadline" tone="secondary" style={styles.words}>
        {words[block]}
      </Text>
      <Button
        title={needsSettings ? settings('ble.openSettings') : t('mobile.gymBeacons.listen.again')}
        variant="tonal"
        size="medium"
        onPress={needsSettings ? () => void openAppSettings() : onRetry}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { alignItems: 'center', gap: spacing[3], padding: spacing[4] },
  words: { textAlign: 'center' },
});
