import { memo, useEffect, useState } from 'react';
import { Platform, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import * as Application from 'expo-application';
import * as Updates from 'expo-updates';
import { getInstallSource, type InstallSource } from '../../modules/install-source/src';
import { formatRelativeTime } from '../lib/format-relative-time';
import { useTheme } from '../providers/theme-provider';
import { Text } from './Text';

// The native version belongs to the installed binary; an OTA only changes the
// update date. Keep both visible so the bundle never hides the app version.
export const CurrentBuildDetails = memo(function CurrentBuildDetails() {
  const { t } = useTranslation('common');
  const { systemColors } = useTheme();
  const [installSource, setInstallSource] = useState<InstallSource | null>(null);
  const nativeVersion = Platform.OS === 'web' ? null : Application.nativeApplicationVersion;
  const updateDate = !Updates.isEmbeddedLaunch ? Updates.createdAt : null;

  useEffect(() => {
    if (Platform.OS !== 'android' || !nativeVersion) {
      return;
    }
    let active = true;
    void getInstallSource()
      .then((source) => {
        if (active) {
          setInstallSource(source);
        }
      })
      .catch(() => {
        // Optional build metadata must never prevent opening What's new.
      });
    return () => {
      active = false;
    };
  }, [nativeVersion]);

  if (!nativeVersion && !updateDate) {
    return null;
  }
  let sourceLabel: string | null = null;
  if (installSource === 'google-play') {
    sourceLabel = t('mobile.changelog.installSource.googlePlay');
  } else if (installSource === 'sideloaded-apk') {
    sourceLabel = t('mobile.changelog.installSource.sideloadedApk');
  }

  return (
    <View>
      {nativeVersion ? (
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {t('mobile.changelog.currentBuildVersion', { version: nativeVersion })}
          {sourceLabel ? ` · ${sourceLabel}` : ''}
        </Text>
      ) : null}
      {updateDate ? (
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {t('mobile.changelog.currentBuild', { date: formatRelativeTime(updateDate.toISOString()) })}
        </Text>
      ) : null}
    </View>
  );
});
