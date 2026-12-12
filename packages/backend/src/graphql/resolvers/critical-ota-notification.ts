import { readCriticalOtaNotification } from '../../services/critical-ota-notification';

export const criticalOtaNotificationQueries = {
  criticalOtaNotification: (
    _parent: unknown,
    args: {
      platform: 'ios' | 'android';
      runtimeVersion: string;
      runningUpdateId?: string | null;
    },
  ) => readCriticalOtaNotification(args.platform, args.runtimeVersion, args.runningUpdateId),
};
