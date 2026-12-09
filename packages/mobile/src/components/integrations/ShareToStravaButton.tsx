import { useCallback } from 'react';
import { Linking, Platform, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Button } from '../Button';
import { Text } from '../Text';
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
import { useFeatureFlag } from '../../providers/feature-flags-provider';
import { SessionShareCard } from './SessionShareCard';
import { STRAVA_ORANGE } from './strava-brand';
import { spacing } from '../../theme/tokens';

type ShareToStravaButtonProps = { sessionId: string; pendingTicks?: number; offline?: boolean };

export function ShareToStravaButton(props: ShareToStravaButtonProps) {
  const stravaEnabled = useFeatureFlag('strava-integration') === true;
  if (!stravaEnabled || Platform.OS === 'web') {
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
  const exportQuery = useSessionIntegrationExport(sessionId);
  const { mutate: syncSession, isPending: sending } = useSyncSessionToIntegration();
  const exported = exportQuery.data;
  const queued = exported?.state === 'QUEUED' || exported?.state === 'UPLOADING';
  const succeeded = exported?.state === 'SUCCEEDED';
  const canView = succeeded && Boolean(exported.externalActivityId) && strava?.connected && strava.status !== 'revoked';
  const uncertain = exported?.state === 'UNCERTAIN';
  const needsReconnect = strava?.status === 'expired' || strava?.status === 'revoked';
  const canUpload = strava?.connected && strava.available && strava.status === 'active';

  useFinalizeIntegrationSession(
    sessionId,
    Boolean(
      ready && canUpload && strava?.autoSyncEnabled && !exportQuery.isPending && !exportQuery.isError && !exported,
    ),
    offline || readiness.offline,
  );

  const handlePress = useCallback(() => {
    if (
      !ready ||
      sending ||
      !canUpload ||
      exportQuery.isPending ||
      exportQuery.isError ||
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

  const renderStravaExportActions = () => {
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
    if (queued || sending) {
      return (
        <>
          <Button
            title={t('summary.sharingToStrava')}
            variant="filled"
            tintColor={STRAVA_ORANGE}
            onPress={handlePress}
            disabled
            loading={sending}
          />
          <Button
            title={t('summary.stravaCheckStatus')}
            variant="text"
            onPress={() => void exportQuery.refetch()}
            disabled={exportQuery.isFetching}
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
            title={t('summary.shareToStrava')}
            variant="filled"
            tintColor={STRAVA_ORANGE}
            onPress={handlePress}
            disabled={!ready || !canUpload || exportQuery.isPending || exportQuery.isError}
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
      {renderStravaExportActions()}
      {exportQuery.isError ? (
        <Button title={t('summary.stravaCheckStatus')} variant="text" onPress={() => void exportQuery.refetch()} />
      ) : null}
      {strava?.connected && !strava.available ? (
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {tSettings('integrations.strava.unavailable')}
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
