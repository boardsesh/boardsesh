import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking, Platform, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Button } from '../Button';
import { Text } from '../Text';
import { useIsAppActive } from '../../lib/app-visibility';
import { useToast } from '../../providers/toast-provider';
import { useTheme } from '../../providers/theme-provider';
import {
  useIntegrationStatuses,
  useSyncSessionToIntegration,
  useSessionIntegrationExport,
  useSessionExportReadiness,
  useFinalizeIntegrationSession,
} from '../../lib/graphql/hooks/use-integrations';
import { SessionExportNotReadyError } from '../../lib/integrations/session-export-readiness';
import { SessionShareCard } from './SessionShareCard';
import { STRAVA_ORANGE } from './strava-brand';
import { spacing } from '../../theme/tokens';

type ShareToStravaButtonProps = { sessionId: string; pendingTicks?: number; offline?: boolean };

export function ShareToStravaButton(props: ShareToStravaButtonProps) {
  if (Platform.OS === 'web') {
    return null;
  }
  return <EnabledShareToStravaButton key={props.sessionId} {...props} />;
}

function EnabledShareToStravaButton({ sessionId, pendingTicks = 0, offline = false }: ShareToStravaButtonProps) {
  const { t } = useTranslation('session');
  const { t: tSettings } = useTranslation('settings');
  const { showToast } = useToast();
  const { systemColors } = useTheme();
  const statuses = useIntegrationStatuses();
  const strava = statuses.data?.find((status) => status.provider === 'STRAVA');
  const readiness = useSessionExportReadiness(sessionId);
  const ready = readiness.ready && pendingTicks === 0 && !offline;
  const focused = useIsFocused();
  const active = useIsAppActive();
  const visible = focused && active && !offline && !readiness.offline;
  const canUpload = strava?.connected && strava.available && strava.status === 'active';
  const automatic = Boolean(canUpload && strava?.autoSyncEnabled);
  const [timedOut, setTimedOut] = useState(false);
  const finalizing = automatic && ready && readiness.finalizing && !timedOut;
  // Only a connected climber can have an export row; the card preview below
  // stays for everyone and does not read this query.
  const exportQuery = useSessionIntegrationExport(sessionId, visible && strava?.connected === true, finalizing);
  const { mutate: syncSession, isPending: sending } = useSyncSessionToIntegration();
  const exported = exportQuery.data;
  const queued = exported?.state === 'QUEUED' || exported?.state === 'UPLOADING';
  const succeeded = exported?.state === 'SUCCEEDED';
  const canView = succeeded && Boolean(exported.externalActivityId) && strava?.connected && strava.status !== 'revoked';
  const uncertain = exported?.state === 'UNCERTAIN';
  const needsReconnect = strava?.status === 'expired' || strava?.status === 'revoked';
  // The local intent is removed just before its acknowledgement refreshes
  // the server row. Keep the manual action hidden across that handoff.
  const starting =
    automatic &&
    ready &&
    !timedOut &&
    !exported &&
    !exportQuery.isError &&
    (readiness.finalizing || exportQuery.isPending || exportQuery.isFetching);
  const sharing = queued || sending || starting;
  useEffect(() => {
    if (!starting) {
      return;
    }
    const timer = setTimeout(() => setTimedOut(true), 30_000);
    return () => clearTimeout(timer);
  }, [starting]);

  useFinalizeIntegrationSession(
    sessionId,
    Boolean(ready && automatic && !exportQuery.isPending && !exportQuery.isError && !exported),
    offline || readiness.offline,
  );

  const handlePress = useCallback(() => {
    if (
      !ready ||
      sending ||
      !canUpload ||
      exportQuery.isPending ||
      exportQuery.isError ||
      starting ||
      queued ||
      uncertain ||
      succeeded
    ) {
      return;
    }
    syncSession(
      { provider: 'STRAVA', sessionId },
      {
        onSuccess: (response) => {
          if (response.syncSessionToIntegration.state === 'FAILED') {
            showToast(t('summary.shareToStravaFailed'), 'error');
          }
        },
        onError: (error) => {
          showToast(
            error instanceof SessionExportNotReadyError
              ? t('summary.stravaWaitingForSync')
              : t('summary.shareToStravaFailed'),
            'error',
          );
        },
      },
    );
  }, [
    canUpload,
    exportQuery.isError,
    exportQuery.isPending,
    starting,
    queued,
    ready,
    sending,
    sessionId,
    showToast,
    succeeded,
    syncSession,
    t,
    uncertain,
  ]);

  const handleView = useCallback(async () => {
    const activityId = exported?.externalActivityId;
    if (!activityId || !/^\d+$/.test(activityId)) {
      return;
    }
    try {
      await Linking.openURL(`https://www.strava.com/activities/${activityId}`);
    } catch {
      showToast(t('summary.stravaOpenFailed'), 'error');
    }
  }, [exported?.externalActivityId, showToast, t]);

  const renderShareAction = () => {
    if (canView) {
      return (
        <Button title={t('summary.viewOnStrava')} variant="filled" tintColor={STRAVA_ORANGE} onPress={handleView} />
      );
    }
    if (succeeded) {
      return (
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {t('summary.stravaAlreadyShared')}
        </Text>
      );
    }
    if (sharing) {
      return (
        <>
          <Button
            title={t('summary.sharingToStrava')}
            variant="filled"
            tintColor={STRAVA_ORANGE}
            onPress={handlePress}
            disabled
            loading={sending || starting}
          />
          <Button
            title={t('summary.stravaCheckStatus')}
            variant="text"
            onPress={() => void exportQuery.refetch()}
            disabled={!visible || exportQuery.isFetching}
          />
        </>
      );
    }
    if (uncertain) {
      return (
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {t('summary.stravaUncertain')}
        </Text>
      );
    }
    if (strava?.connected) {
      return (
        <>
          <Button
            title={exported?.state === 'FAILED' ? t('summary.retryStrava') : t('summary.shareToStrava')}
            variant="filled"
            tintColor={STRAVA_ORANGE}
            onPress={handlePress}
            disabled={!visible || !ready || !canUpload || exportQuery.isPending || exportQuery.isError}
          />
          {needsReconnect ? (
            <Text variant="footnote" color={systemColors.secondaryLabel}>
              {t('summary.stravaReconnect')}
            </Text>
          ) : null}
        </>
      );
    }
    return null;
  };
  return (
    <View style={styles.actions}>
      {renderShareAction()}
      {exportQuery.isError && !sharing ? (
        <Button
          title={t('summary.stravaCheckStatus')}
          variant="text"
          disabled={!visible}
          onPress={() => void exportQuery.refetch()}
        />
      ) : null}
      {/* Only where the Strava block already speaks: never a standing line for
          climbers who are not connected (the summary's offer covers them). */}
      {strava?.connected && !strava.available ? (
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {strava.unavailableReason === 'full'
            ? tSettings('integrations.strava.full')
            : tSettings('integrations.strava.unavailable')}
        </Text>
      ) : null}
      {!ready ? (
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {t('summary.stravaWaitingForSync')}
        </Text>
      ) : null}
      <SessionShareCard sessionId={sessionId} disabled={!ready} />
    </View>
  );
}

const styles = StyleSheet.create({ actions: { gap: spacing[2] } });
