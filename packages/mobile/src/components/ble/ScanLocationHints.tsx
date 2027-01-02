import { useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { AndroidScanLocationHint } from '../../lib/ble/use-android-scan-location-hint';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { Text } from '../Text';

/**
 * The OS is withholding a scan's results, so say that instead of blaming the
 * board. Two cases, never both: location not allowed on a build older than
 * versionCode 2000761 (Android 12+), or the system Location switch off on
 * Android 11 and below. See android-scan-location-gate.ts.
 */
export function ScanLocationHints({ hint }: { hint: AndroidScanLocationHint }) {
  const { t } = useTranslation('settings');
  const { systemColors } = useTheme();
  const { requestLocationPermission, promptEnableLocationServices } = hint;
  const handleGrantLocation = useCallback(() => {
    void requestLocationPermission();
  }, [requestLocationPermission]);
  const handleEnableLocationServices = useCallback(() => {
    void promptEnableLocationServices();
  }, [promptEnableLocationServices]);

  if (hint.shouldOfferLocationGrant || hint.wasGranted) {
    return (
      <View style={styles.hint}>
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {t('ble.locationHintTitle')}
        </Text>
        <Text variant="caption1" color={systemColors.secondaryLabel} style={styles.body}>
          {hint.wasGranted ? t('ble.locationHintGranted') : t('ble.locationHintBody')}
        </Text>
        {hint.shouldOfferLocationGrant && (
          <Button
            title={t('ble.locationHintGrant')}
            onPress={handleGrantLocation}
            variant="text"
            size="medium"
            loading={hint.isRequesting}
          />
        )}
      </View>
    );
  }
  if (hint.shouldOfferLocationServicesEnable || hint.servicesWereEnabled) {
    return (
      <View style={styles.hint}>
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {t('ble.locationServicesHintTitle')}
        </Text>
        <Text variant="caption1" color={systemColors.secondaryLabel} style={styles.body}>
          {hint.servicesWereEnabled ? t('ble.locationServicesHintEnabled') : t('ble.locationServicesHintBody')}
        </Text>
        {hint.shouldOfferLocationServicesEnable && (
          <Button
            title={t('ble.locationServicesHintEnable')}
            onPress={handleEnableLocationServices}
            variant="text"
            size="medium"
            loading={hint.isPromptingServices}
          />
        )}
      </View>
    );
  }
  return null;
}

const styles = StyleSheet.create({
  hint: {
    alignItems: 'center',
    gap: spacing[1],
    paddingBottom: spacing[2],
  },
  body: {
    textAlign: 'center',
  },
});
