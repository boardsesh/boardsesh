import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { CardActionRow } from '../../CardActionRow';
import { Text } from '../../Text';
import type { OfflineQueryReason } from '../../../hooks/use-offline-query-state';
import { useTheme } from '../../../providers/theme-provider';
import { formatDurationMinutes } from '../../../lib/format-duration-minutes';
import { spacing } from '../../../theme/tokens';

/**
 * Why there are no climbers to show, sized for a card. `OfflineState` is a
 * full-screen placard; inside the drawer it would push every card below it off
 * the screen.
 */
export const ClimbersBlocked = memo(function ClimbersBlocked({
  reason,
  retryAfterSeconds,
  onRetry,
}: {
  reason: OfflineQueryReason;
  retryAfterSeconds?: number;
  onRetry: () => void;
}) {
  const { t } = useTranslation('session');
  const { t: tAuth } = useTranslation('auth');
  const { t: tCommon } = useTranslation('common');
  const { systemColors } = useTheme();

  // Literal keys per reason: the i18n linter rejects a computed key. A failed
  // request or our server being down is not a signal problem, and never says so.
  const words = (() => {
    if (retryAfterSeconds !== undefined) {
      const body =
        retryAfterSeconds < 60
          ? tAuth('login.toasts.retryInSeconds', { seconds: Math.ceil(retryAfterSeconds) })
          : tAuth('login.toasts.retryAfter', { duration: formatDurationMinutes(Math.ceil(retryAfterSeconds / 60), t) });
      return { title: tCommon('mobile.offlineState.errorTitle'), body };
    }
    switch (reason) {
      case 'backend_unreachable':
        return {
          title: tCommon('mobile.offlineState.serverTitle'),
          body: tCommon('mobile.offlineState.serverBody'),
        };
      case 'offline_mode':
        return {
          title: tCommon('mobile.offlineState.offlineModeTitle'),
          body: t('mobile.climberLogs.offlineBody'),
        };
      case 'error':
        return { title: tCommon('mobile.offlineState.errorTitle'), body: tCommon('mobile.offlineState.errorBody') };
      default:
        return { title: tCommon('mobile.offlineState.title'), body: t('mobile.climberLogs.offlineBody') };
    }
  })();

  return (
    <View style={styles.block}>
      <Text variant="headline">{words.title}</Text>
      <Text variant="subheadline" color={systemColors.secondaryLabel}>
        {words.body}
      </Text>
      <CardActionRow
        primary={{ title: tCommon('mobile.offlineState.retry'), variant: 'tonal', size: 'small', onPress: onRetry }}
        style={styles.action}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  block: {
    gap: spacing[2],
  },
  action: {
    marginTop: spacing[1],
  },
});
