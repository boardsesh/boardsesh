// The session summary's Strava offer: mounted only when the post-session
// arbiter gave Strava the prompt slot. Owns the state machine, the connect,
// the upload of the session on screen and the "You're set" sheet.
//
// The session on screen ended before the connect, so the server's automatic
// upload never backfills it. The climber connected from this session's own
// screen after reading "Put this session on Strava", so it is uploaded here
// as a manual export once it is ready.

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { Linking, type StyleProp, type ViewStyle } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useToast } from '../../providers/toast-provider';
import {
  useIntegrationStatuses,
  useSessionExportReadiness,
  useSessionIntegrationExport,
  useStravaSlots,
  useSyncSessionToIntegration,
} from '../../lib/graphql/hooks/use-integrations';
import { connectStrava } from '../../lib/integrations/strava';
import { useStravaPrompt } from '../../lib/integrations/use-strava-prompt';
import { SessionShareCardSheet } from './SessionShareCard';
import { StravaOnboardingCard } from './StravaOnboardingCard';
import { sessionUploadStatus, stravaPromptReducer } from './strava-prompt-machine';

type PostSessionStravaPromptProps = {
  sessionId: string;
  pendingTicks?: number;
  offline?: boolean;
  style?: StyleProp<ViewStyle>;
};

export function PostSessionStravaPrompt({
  sessionId,
  pendingTicks = 0,
  offline = false,
  style,
}: PostSessionStravaPromptProps) {
  const { t } = useTranslation('session');
  const { showToast } = useToast();
  const [phase, dispatch] = useReducer(stravaPromptReducer, 'offer');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [uploadIntent, setUploadIntent] = useState(false);
  const [uploadRequestFailed, setUploadRequestFailed] = useState(false);

  // Asked only while this offer is mounted, so no other screen (and no capture
  // flow) sends it.
  const slots = useStravaSlots(true);
  const slotsSettled = slots.isFetched || slots.isError;
  // Filled up since the statuses loaded: say nothing rather than offer a dead end.
  const slotsOpen = slots.data?.available !== false;
  const remainingSlots = slots.data?.remainingSlots ?? null;

  const prompt = useStravaPrompt({ shown: phase === 'offer' && slotsSettled && slotsOpen, remainingSlots });
  const { accept, dismiss, resolveFull } = prompt;

  const { data: statuses, refetch: refetchStatuses } = useIntegrationStatuses();
  const strava = statuses?.find((status) => status.provider === 'STRAVA');
  const canUpload = Boolean(strava?.connected && strava.available && strava.status === 'active');

  const readiness = useSessionExportReadiness(sessionId);
  const ready = readiness.ready && pendingTicks === 0 && !offline;
  const exportQuery = useSessionIntegrationExport(sessionId, phase === 'connected');
  const { mutate: syncSession, isPending: sending } = useSyncSessionToIntegration();

  const connectingRef = useRef(false);
  const handleConnect = useCallback(() => {
    if (connectingRef.current) return;
    connectingRef.current = true;
    dispatch({ type: 'connect' });
    void (async () => {
      try {
        const result = await connectStrava('session_summary');
        dispatch({ type: 'result', result });
        if (result === 'connected') {
          accept();
          setUploadIntent(true);
          // The sheet reads who they connected as and the switch from the statuses.
          await refetchStatuses();
          setSheetOpen(true);
          return;
        }
        if (result === 'full') resolveFull();
        // A connection can land even when the redirect came back ambiguous.
        void refetchStatuses();
      } finally {
        connectingRef.current = false;
      }
    })();
  }, [accept, refetchStatuses, resolveFull]);

  // Upload this session once: when the connect landed, the session can be
  // exported, and the server has no export for it yet.
  const uploadStartedRef = useRef(false);
  useEffect(() => {
    if (!uploadIntent || uploadStartedRef.current) return;
    if (!ready || !canUpload || exportQuery.isPending || exportQuery.isError) return;
    uploadStartedRef.current = true;
    if (exportQuery.data) return;
    syncSession({ provider: 'STRAVA', sessionId }, { onError: () => setUploadRequestFailed(true) });
  }, [
    uploadIntent,
    ready,
    canUpload,
    exportQuery.isPending,
    exportQuery.isError,
    exportQuery.data,
    syncSession,
    sessionId,
  ]);

  const exported = exportQuery.data;
  const uploadStatus = sessionUploadStatus({
    exported,
    sending,
    requestFailed: uploadRequestFailed,
    ready,
  });
  const activityId = exported?.state === 'SUCCEEDED' ? exported.externalActivityId : null;
  const handleViewActivity = useCallback(async () => {
    if (!activityId || !/^\d+$/.test(activityId)) return;
    try {
      await Linking.openURL(`https://www.strava.com/activities/${activityId}`);
    } catch {
      showToast(t('summary.stravaOpenFailed'), 'error');
    }
  }, [activityId, showToast, t]);
  const viewActivity = useCallback(() => void handleViewActivity(), [handleViewActivity]);

  const handleNotNow = useCallback(() => {
    dismiss('once');
    dispatch({ type: 'dismiss' });
  }, [dismiss]);
  const handleNever = useCallback(() => {
    dismiss('forever');
    dispatch({ type: 'dismiss' });
  }, [dismiss]);
  const handleAcknowledgeFull = useCallback(() => dispatch({ type: 'acknowledgeFull' }), []);
  const handleOpenCard = useCallback(() => setSheetOpen(true), []);
  const handleCloseSheet = useCallback(() => setSheetOpen(false), []);

  if (phase === 'hidden') return null;
  if (phase === 'offer' && (!slotsSettled || !slotsOpen)) return null;

  return (
    <>
      <StravaOnboardingCard
        phase={phase}
        remainingSlots={remainingSlots}
        uploadStatus={uploadStatus}
        onConnect={handleConnect}
        onNotNow={handleNotNow}
        onNever={handleNever}
        onAcknowledgeFull={handleAcknowledgeFull}
        onOpenCard={handleOpenCard}
        style={style}
      />
      {phase === 'connected' ? (
        <SessionShareCardSheet
          sessionId={sessionId}
          visible={sheetOpen}
          onClose={handleCloseSheet}
          mode="justConnected"
          disabled={!ready}
          uploadStatus={uploadStatus}
          onViewActivity={activityId ? viewActivity : undefined}
        />
      ) : null}
    </>
  );
}
