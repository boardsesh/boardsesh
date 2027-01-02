import { useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { ScanAccess } from '../../lib/ble/use-scan-access';
import { openAppSettings } from '../../lib/open-app-settings';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { Text } from '../Text';

/**
 * In place of a scan Android won't allow yet: why, and the two ways on. Allow
 * location and the picker scans, or pick from Android's own list with no
 * location at all. With Location switched off neither works, so turning it on
 * is then the only button. `useScanAccess` holds the rules.
 *
 * `align`: centred in a picker sheet, leading in a card or a form.
 */
export function ScanAccessPanel({ access, align = 'center' }: { access: ScanAccess; align?: 'center' | 'start' }) {
  const { t } = useTranslation('settings');
  const handleOpenSettings = useCallback(() => {
    void openAppSettings();
  }, []);
  const isLocationOff = access.block === 'location_off';
  const textStyle = align === 'center' ? styles.centeredText : undefined;

  const body = () => {
    if (isLocationOff) {
      return t('ble.scanAccess.locationOffBody');
    }
    if (!access.hasSystemList) {
      return t('ble.scanAccess.locationOnlyBody');
    }
    if (access.listOutcome === 'none_found') {
      return t('ble.scanAccess.noneFound');
    }
    if (access.listOutcome === 'failed') {
      return t('ble.scanAccess.listFailed');
    }
    if (access.listOutcome === 'unknown_device') {
      return t('ble.scanAccess.unknownDevice');
    }
    return t('ble.scanAccess.body');
  };

  return (
    <View style={[styles.panel, align === 'center' && styles.centered]} accessibilityLiveRegion="polite">
      <Text variant="subheadline" style={textStyle}>
        {isLocationOff ? t('ble.locationServicesHintTitle') : t('ble.scanAccess.title')}
      </Text>
      <Text variant="footnote" tone="secondary" style={textStyle}>
        {body()}
      </Text>
      {isLocationOff ? (
        <Button
          title={t('ble.locationServicesHintEnable')}
          onPress={access.turnOnLocation}
          variant="tonal"
          size="medium"
          loading={access.busy === 'location'}
        />
      ) : (
        <View style={[styles.actions, align === 'center' && styles.centeredActions]}>
          <Button
            title={t('ble.locationHintGrant')}
            onPress={access.allowLocation}
            variant="tonal"
            size="medium"
            loading={access.busy === 'location'}
            disabled={access.busy === 'system_list'}
          />
          {access.hasSystemList ? (
            <Button
              title={t('ble.scanAccess.useSystemList')}
              onPress={access.openSystemList}
              variant="text"
              size="medium"
              loading={access.busy === 'system_list'}
              disabled={access.busy === 'location'}
            />
          ) : null}
          {/* Android stops showing its question after a second no. */}
          {access.locationRefused || !access.hasSystemList ? (
            <Button title={t('ble.openSettings')} onPress={handleOpenSettings} variant="text" size="medium" />
          ) : null}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    gap: spacing[2],
    alignItems: 'flex-start',
  },
  centered: {
    alignItems: 'center',
    paddingVertical: spacing[3],
  },
  centeredText: {
    textAlign: 'center',
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing[2],
  },
  centeredActions: {
    justifyContent: 'center',
  },
});
