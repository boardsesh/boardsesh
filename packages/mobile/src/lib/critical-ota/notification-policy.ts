import type { ReleaseContextInput } from '@boardsesh/shared-schema';

/** Preview pins and voluntary early updates must never be redirected by stable advice. */
export function allowsCriticalOtaNotification(input: {
  enabled: boolean;
  focused: boolean;
  active: boolean;
  launchReady: boolean;
  sessionId: string | null;
  platform: string;
  development: boolean;
  updatesEnabled: boolean;
  context: ReleaseContextInput;
}): boolean {
  return (
    input.enabled &&
    input.focused &&
    input.active &&
    input.launchReady &&
    input.sessionId === null &&
    (input.platform === 'ios' || input.platform === 'android') &&
    !input.development &&
    input.updatesEnabled &&
    input.context.channel === 'production' &&
    (input.context.branch == null || input.context.branch === 'production') &&
    typeof input.context.runtimeVersion === 'string' &&
    input.context.runtimeVersion.length > 0
  );
}
