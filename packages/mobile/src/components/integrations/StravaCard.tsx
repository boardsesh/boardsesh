import { useCallback, useState } from 'react';
import { ActivityIndicator, Image, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { IntegrationStatus } from '@boardsesh/shared-schema';
import { Text } from '../Text';
import { Button } from '../Button';
import { ListRow } from '../ListRow';
import { SwitchRow } from '../SwitchRow';
import { useTheme } from '../../providers/theme-provider';
import { useToast } from '../../providers/toast-provider';
import { useConfirm } from '../../providers/dialog-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { connectStrava } from '../../lib/integrations';
import {
  useDisconnectIntegration,
  useIntegrationStatuses,
  useSetIntegrationAutoSync,
} from '../../lib/graphql/hooks/use-integrations';
import { STRAVA_ORANGE } from './strava-brand';

function findStravaStatus(statuses: IntegrationStatus[] | undefined): IntegrationStatus | undefined {
  return statuses?.find((status) => status.provider === 'STRAVA');
}

export function StravaCard() {
  const { t } = useTranslation('settings');
  const { t: tCommon } = useTranslation('common');
  const { systemColors } = useTheme();
  const { showToast } = useToast();
  const confirm = useConfirm();
  const { data: statuses, isLoading, isError, refetch } = useIntegrationStatuses();
  // Destructure .mutate (stable across renders per React Query) — the
  // mutation object itself is a fresh reference every render and would churn
  // the useCallback identities below.
  const { mutate: setAutoSyncMutate, isPending: changingAutoSync } = useSetIntegrationAutoSync();
  const { mutate: disconnectIntegrationMutate, isPending: disconnecting } = useDisconnectIntegration();
  const [connecting, setConnecting] = useState(false);

  const strava = findStravaStatus(statuses);
  const canConnect = Platform.OS !== 'web' && strava?.available === true;

  const handleConnect = useCallback(() => {
    if (!canConnect || connecting) {
      return;
    }
    setConnecting(true);
    void (async () => {
      try {
        const result = await connectStrava('settings');
        // Refresh status regardless of outcome so the card reflects a
        // connection that landed even if the result came back ambiguous.
        await refetch();
        if (result === 'connected') {
          showToast(t('integrations.toast.connected'), 'success');
        } else if (result === 'error') {
          showToast(t('integrations.toast.connectFailed'), 'error');
        } else if (result === 'full') {
          showToast(t('integrations.toast.full'), 'info');
        }
        // 'cancelled' is a deliberate user choice — no toast.
      } finally {
        setConnecting(false);
      }
    })();
  }, [canConnect, connecting, refetch, showToast, t]);

  const handleAutoSyncChange = useCallback(
    (enabled: boolean) => {
      // The mutation hook owns the optimistic cache update.
      if (changingAutoSync) {
        return;
      }
      setAutoSyncMutate(
        { provider: 'STRAVA', enabled },
        {
          onError: () => showToast(t('integrations.toast.autoSyncFailed'), 'error'),
        },
      );
    },
    [changingAutoSync, setAutoSyncMutate, showToast, t],
  );

  const handleDisconnect = useCallback(async () => {
    const confirmed = await confirm({
      title: t('integrations.strava.disconnectConfirmTitle'),
      message: t('integrations.strava.disconnectConfirmBody'),
      confirmLabel: t('integrations.strava.disconnect'),
      cancelLabel: tCommon('actions.cancel'),
      destructive: true,
    });
    if (!confirmed) {
      return;
    }
    disconnectIntegrationMutate(
      { provider: 'STRAVA' },
      {
        onSuccess: () => {
          showToast(t('integrations.toast.disconnected'), 'success');
        },
        onError: () => {
          // The card stays in its connected state (statuses are only
          // invalidated on success) — tell the user the tap did nothing.
          showToast(t('integrations.toast.disconnectFailed'), 'error');
        },
      },
    );
  }, [confirm, disconnectIntegrationMutate, showToast, t, tCommon]);

  const cardBackground = { backgroundColor: systemColors.secondaryGroupedBackground };

  if (isLoading && !strava) {
    return (
      <View style={[styles.card, styles.loadingCard, cardBackground]}>
        <ActivityIndicator color={systemColors.accent} />
      </View>
    );
  }

  if (!strava?.connected) {
    const unavailableMessage = () => {
      if (isError) {
        return t('integrations.strava.loadFailed');
      }
      if (strava?.unavailableReason === 'full') {
        return t('integrations.strava.full');
      }
      return t('integrations.strava.unavailable');
    };
    return (
      <>
        <View style={[styles.card, styles.paddedCard, cardBackground]}>
          {canConnect ? (
            <View style={styles.connectRow}>
              {/* Preserve Strava artwork without ripple, scaling or disabled opacity. */}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('integrations.strava.connect')}
                accessibilityState={{ busy: connecting }}
                onPress={handleConnect}
                disabled={connecting}
              >
                <Image
                  source={require('../../../assets/strava/connect-with-strava.png')}
                  style={styles.connectArtwork}
                  accessible={false}
                />
              </Pressable>
              {connecting ? <ActivityIndicator color={STRAVA_ORANGE} /> : null}
            </View>
          ) : (
            <Text variant="body">{unavailableMessage()}</Text>
          )}
          {isError ? <Button title={tCommon('actions.retry')} variant="text" onPress={() => void refetch()} /> : null}
        </View>
        <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.footer}>
          {t('integrations.strava.connectDescription')}
        </Text>
      </>
    );
  }

  const accountLabel = strava.externalAccountName
    ? t('integrations.strava.connectedAs', { name: strava.externalAccountName })
    : t('integrations.strava.connected');
  const needsReconnect = strava.status === 'expired' || strava.status === 'revoked';

  return (
    <>
      <View style={[styles.card, cardBackground]}>
        <ListRow title={accountLabel} showSeparator />
        <SwitchRow
          label={t('integrations.strava.autoSync')}
          value={strava.autoSyncEnabled}
          onValueChange={handleAutoSyncChange}
          disabled={
            changingAutoSync ||
            disconnecting ||
            ((!canConnect || strava.status !== 'active') && !strava.autoSyncEnabled)
          }
        />
        {needsReconnect ? (
          <View style={styles.reconnectBlock}>
            <Button
              title={t('integrations.strava.reconnect')}
              variant="filled"
              tintColor={STRAVA_ORANGE}
              onPress={handleConnect}
              disabled={connecting || !canConnect}
              loading={connecting}
            />
          </View>
        ) : null}
      </View>
      {/* The expiry is what the climber needs to act on, so it leads the footer. */}
      <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.footer}>
        {needsReconnect
          ? `${t('integrations.strava.expired')}\n\n${t('integrations.strava.autoSyncDescription')}`
          : t('integrations.strava.autoSyncDescription')}
      </Text>
      {/* Disconnect is its own row in its own card, so a destructive action never
          shares a card with the switch it would turn off. */}
      <View style={[styles.card, styles.disconnectCard, cardBackground]}>
        <Button
          title={t('integrations.strava.disconnect')}
          variant="text"
          role="destructive"
          onPress={handleDisconnect}
          disabled={disconnecting}
          loading={disconnecting}
        />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  card: {
    overflow: 'hidden',
    borderRadius: borderRadius.lg,
    marginHorizontal: spacing[4],
  },
  loadingCard: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing[6],
  },
  paddedCard: {
    padding: spacing[4],
  },
  connectRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
  },
  connectArtwork: {
    width: 237,
    height: 48,
  },
  reconnectBlock: {
    paddingHorizontal: spacing[4],
    paddingBottom: spacing[3],
  },
  footer: {
    paddingHorizontal: spacing[4],
    paddingTop: spacing[2],
  },
  disconnectCard: {
    marginTop: spacing[4],
    alignItems: 'flex-start',
    paddingHorizontal: spacing[2],
  },
});
