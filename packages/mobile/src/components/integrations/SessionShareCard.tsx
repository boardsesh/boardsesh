import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import type { SessionCardFormat } from '@boardsesh/shared-schema';
import { Button } from '../Button';
import { useToast } from '../../providers/toast-provider';
import { track } from '../../lib/analytics';
import {
  useIntegrationSessionPreview,
  useIntegrationStatuses,
  useSetIntegrationAutoSync,
} from '../../lib/graphql/hooks/use-integrations';
import { sessionCardLoadErrorMessage } from '../../lib/integrations/session-card-error';
import { shareSessionCard } from '../../lib/integrations/share-session-card';
import {
  SessionShareCardSheetView,
  type JustConnectedDetails,
  type SessionShareCardSheetMode,
  type SessionUploadStatus,
} from './SessionShareCardSheetView';

export type SessionShareCardSheetProps = {
  sessionId: string;
  visible: boolean;
  onClose: () => void;
  mode: SessionShareCardSheetMode;
  disabled: boolean;
  /** `justConnected` only: this session's upload, owned by the summary's Strava prompt. */
  uploadStatus?: SessionUploadStatus;
  onViewActivity?: () => void;
};

/**
 * The card sheet's container: renders the card once per open, saves it through
 * the OS share sheet, and in `justConnected` mode drives the auto-upload switch.
 */
export function SessionShareCardSheet({
  sessionId,
  visible,
  onClose,
  mode,
  disabled,
  uploadStatus = 'waiting',
  onViewActivity,
}: SessionShareCardSheetProps) {
  const { t } = useTranslation('session');
  const { t: tSettings } = useTranslation('settings');
  const { showToast } = useToast();
  const [sharing, setSharing] = useState(false);
  const [format, setFormat] = useState<SessionCardFormat>('SQUARE');
  const preview = useIntegrationSessionPreview(sessionId, format, visible && !disabled);
  const justConnected = mode === 'justConnected';
  const { data: statuses } = useIntegrationStatuses();
  const strava = justConnected ? statuses?.find((status) => status.provider === 'STRAVA') : undefined;
  const { mutate: setAutoSync, isPending: changingAutoSync } = useSetIntegrationAutoSync();
  const { refetch: refetchPreview } = preview;

  const handleShare = useCallback(async () => {
    if (!preview.data || sharing || disabled) {
      return;
    }
    setSharing(true);
    try {
      await shareSessionCard(
        preview.data.imageDataUrl,
        t('summary.stravaCard.save'),
        preview.data.credentialGeneration,
      );
      track(SHARED_EVENTS.SessionCardShareOpened, { format, source: justConnected ? 'just_connected' : 'card_sheet' });
    } catch {
      showToast(t('summary.stravaCard.saveFailed'), 'error');
    } finally {
      setSharing(false);
    }
  }, [disabled, format, justConnected, preview.data, sharing, showToast, t]);
  const handleSave = useCallback(() => void handleShare(), [handleShare]);
  const handleRetry = useCallback(() => void refetchPreview(), [refetchPreview]);

  const handleAutoSyncChange = useCallback(
    (enabled: boolean) => {
      if (changingAutoSync) {
        return;
      }
      setAutoSync(
        { provider: 'STRAVA', enabled },
        { onError: () => showToast(tSettings('integrations.toast.autoSyncFailed'), 'error') },
      );
    },
    [changingAutoSync, setAutoSync, showToast, tSettings],
  );

  const details: JustConnectedDetails | undefined =
    justConnected && strava?.connected
      ? {
          accountName: strava.externalAccountName ?? null,
          autoSyncEnabled: strava.autoSyncEnabled,
          autoSyncDisabled: changingAutoSync || strava.status !== 'active',
          onAutoSyncChange: handleAutoSyncChange,
          uploadStatus,
          onViewActivity,
        }
      : undefined;
  const imageUri = preview.data?.imageDataUrl;

  return (
    <SessionShareCardSheetView
      visible={visible}
      onClose={onClose}
      mode={details ? 'justConnected' : 'preview'}
      format={format}
      onFormatChange={setFormat}
      image={imageUri ? { uri: imageUri } : null}
      imageName={preview.data?.name}
      imageDescription={preview.data?.description}
      pending={preview.isPending && visible && !disabled}
      errorMessage={preview.isError ? sessionCardLoadErrorMessage(preview.error, t) : null}
      onRetry={handleRetry}
      disabled={disabled}
      saving={sharing}
      onSave={handleSave}
      justConnected={details}
    />
  );
}

/** "Preview session card": the text button under Share to Strava and its sheet. */
export function SessionShareCard({ sessionId, disabled }: { sessionId: string; disabled: boolean }) {
  const { t } = useTranslation('session');
  const [open, setOpen] = useState(false);
  const handleClose = useCallback(() => setOpen(false), []);
  const handleOpen = useCallback(() => setOpen(true), []);
  return (
    <>
      <Button title={t('summary.stravaCard.preview')} variant="text" onPress={handleOpen} disabled={disabled} />
      <SessionShareCardSheet
        sessionId={sessionId}
        visible={open}
        onClose={handleClose}
        mode="preview"
        disabled={disabled}
      />
    </>
  );
}
