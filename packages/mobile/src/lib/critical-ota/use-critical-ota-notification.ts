import { useCallback, useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { useIsFocused } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import * as Updates from 'expo-updates';
import {
  CRITICAL_OTA_NOTIFICATION,
  type CriticalOtaNotificationResponse,
} from '@boardsesh/graphql/operations/critical-ota-notification';
import { getHttpClient } from '../graphql/client';
import { getPreference, setPreference } from '../preference-store';
import { readMobileReleaseContext } from '../release-context';
import { useIsAppActive } from '../app-visibility';
import { useLaunchReady } from '../../providers/launch-ready-context';
import { useQueueSessionId } from '../../providers/queue-provider';
import { allowsCriticalOtaNotification } from './notification-policy';

const DISMISSED_KEY = 'criticalOtaDismissedUpdateV1';

export function useCriticalOtaNotification(enabled: boolean) {
  const focused = useIsFocused();
  const active = useIsAppActive();
  const launchReady = useLaunchReady();
  const { sessionId } = useQueueSessionId();
  const context = readMobileReleaseContext();
  const platform = Platform.OS === 'ios' ? 'ios' : 'android';
  const eligible = allowsCriticalOtaNotification({
    enabled,
    focused,
    active,
    launchReady,
    sessionId,
    platform: Platform.OS,
    development: __DEV__,
    updatesEnabled: Updates.isEnabled,
    context,
  });
  const [dismissedId, setDismissedId] = useState<string | null>();
  useEffect(() => {
    if (!eligible || dismissedId !== undefined) return;
    let cancelled = false;
    void getPreference<unknown>(DISMISSED_KEY)
      .then((stored) => {
        if (!cancelled) setDismissedId(typeof stored === 'string' ? stored : null);
      })
      .catch(() => {
        /* A failed preference read suppresses advice until the next focus. */
      });
    return () => {
      cancelled = true;
    };
  }, [eligible, dismissedId]);
  const query = useQuery({
    queryKey: ['criticalOtaNotification', platform, context.runtimeVersion, context.updateId],
    queryFn: async ({ signal }): Promise<CriticalOtaNotificationResponse['criticalOtaNotification']> => {
      try {
        const response = await getHttpClient().request<CriticalOtaNotificationResponse>({
          document: CRITICAL_OTA_NOTIFICATION,
          variables: { platform, runtimeVersion: context.runtimeVersion, runningUpdateId: context.updateId },
          signal,
        });
        return response.criticalOtaNotification;
      } catch {
        return null;
      }
    },
    enabled: eligible && dismissedId !== undefined,
    staleTime: 60_000,
    refetchInterval: eligible ? 60_000 : false,
    retry: false,
  });
  const announcement =
    eligible && dismissedId !== undefined && query.data?.updateId !== dismissedId ? query.data : null;
  const dismiss = useCallback(() => {
    if (!announcement) return;
    setDismissedId(announcement.updateId);
    void setPreference(DISMISSED_KEY, announcement.updateId).catch(() => {});
  }, [announcement]);
  return { announcement, dismiss };
}
