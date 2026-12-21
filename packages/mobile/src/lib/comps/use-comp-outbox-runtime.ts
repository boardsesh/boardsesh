import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useViewerUserId } from '../../hooks/use-viewer-user-id';
import { useAuth } from '../../providers/auth-provider';
import { selectEffectiveOffline, useConnectivityField } from '../connectivity/use-connectivity';
import { compLiveQueryKey } from './comp-query-keys';
import { mergeSnapshotEntry, type CompSnapshotEntry } from './comp-live-snapshot';
import { compScoreOutbox, setCompOutboxSnapshotBridge } from './comp-score-outbox-store';

/**
 * Runs the score outbox for the signed-in account: points it at that account's
 * saved taps, hands it the comp's snapshot from the query cache before each
 * send and writes each answer's snapshot back, and sends as soon as the phone
 * is online again or the app comes back to the front. Mounted once, at the app
 * root, by `CompRuntime`.
 */
export function useCompOutboxRuntime(): void {
  const { isAuthenticated } = useAuth();
  const userId = useViewerUserId();
  const queryClient = useQueryClient();
  const offline = useConnectivityField(selectEffectiveOffline);

  useEffect(() => {
    compScoreOutbox.setOwner(isAuthenticated ? userId : null);
  }, [isAuthenticated, userId]);

  useEffect(() => {
    setCompOutboxSnapshotBridge({
      read: (compUuid) => queryClient.getQueryData<CompSnapshotEntry>(compLiveQueryKey(compUuid))?.snapshot ?? null,
      write: (compUuid, snapshot, receivedAtMs) =>
        queryClient.setQueryData<CompSnapshotEntry>(compLiveQueryKey(compUuid), (current) =>
          mergeSnapshotEntry(current, snapshot, receivedAtMs),
        ),
    });
    return () => setCompOutboxSnapshotBridge(null);
  }, [queryClient]);

  useEffect(() => {
    if (!offline) {
      compScoreOutbox.wake();
    }
  }, [offline]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        compScoreOutbox.wake();
      }
    });
    return () => subscription.remove();
  }, []);
}
