import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { spacing } from '../../theme/tokens';
import type { ScanAccess } from '../../lib/ble/use-scan-access';
import { ScanAccessPanel } from '../ble/ScanAccessPanel';
import { Button } from '../Button';
import { Card } from '../Card';
import { Text } from '../Text';

/**
 * What to say when the scan heard nothing and Android is plausibly
 * withholding its results (see `useAndroidScanLocationHint`): grant location
 * on old binaries, or turn Location on on Android 6 to 11. The action rescans
 * when it works.
 */
export type HiddenResultsHint = {
  kind: 'grant_location' | 'enable_location_services';
  busy: boolean;
  onPress: () => void;
};

export type InRangeLocationHint =
  | HiddenResultsHint
  /** This Android build may not scan at all yet: location, or Android's own device list. */
  | { kind: 'scan_access'; access: ScanAccess };

/**
 * Android is withholding what the scan heard: say why and offer the fix, in
 * the device picker's own words. Literal keys per kind: the i18n lint rejects a
 * computed one.
 */
export function LocationHintBlock({ hint }: { hint: InRangeLocationHint }) {
  const { t } = useTranslation('settings');
  if (hint.kind === 'scan_access') {
    return (
      <View style={styles.card}>
        <Card>
          <ScanAccessPanel access={hint.access} align="start" />
        </Card>
      </View>
    );
  }
  const grant = hint.kind === 'grant_location';
  return (
    <View style={styles.hintBlock} accessibilityLiveRegion="polite">
      <Text variant="footnote" tone="secondary">
        {grant ? t('ble.locationHintTitle') : t('ble.locationServicesHintTitle')}
      </Text>
      <Text variant="caption1" tone="secondary">
        {grant ? t('ble.locationHintBody') : t('ble.locationServicesHintBody')}
      </Text>
      <View style={styles.textAction}>
        <Button
          title={grant ? t('ble.locationHintGrant') : t('ble.locationServicesHintEnable')}
          variant="text"
          size="small"
          loading={hint.busy}
          onPress={hint.onPress}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    paddingHorizontal: spacing[4],
  },
  hintBlock: {
    paddingHorizontal: spacing[4],
    gap: spacing[1],
  },
  textAction: {
    alignItems: 'flex-start',
  },
});
