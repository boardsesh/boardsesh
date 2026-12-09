import { gql } from 'graphql-request';
import type { CriticalOtaNotification } from '@boardsesh/shared-schema/critical-ota-notification';

export const CRITICAL_OTA_NOTIFICATION = gql`
  query CriticalOtaNotification($platform: MobileStorePlatform!, $runtimeVersion: String!, $runningUpdateId: String) {
    criticalOtaNotification(platform: $platform, runtimeVersion: $runtimeVersion, runningUpdateId: $runningUpdateId) {
      updateId
      runtimeVersion
      publishedAt
    }
  }
`;

export type CriticalOtaNotificationResponse = {
  criticalOtaNotification: Pick<CriticalOtaNotification, 'updateId' | 'runtimeVersion' | 'publishedAt'> | null;
};
