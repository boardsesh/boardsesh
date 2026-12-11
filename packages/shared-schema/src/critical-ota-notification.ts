/** Identity of a critical update already published to the stable production branch. */
export type CriticalOtaNotification = {
  schemaVersion: 1;
  platform: 'ios' | 'android';
  runtimeVersion: string;
  updateId: string;
  publishedAt: string;
};

export const OTA_UPDATE_UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
export const OTA_RUNTIME_VERSION = /^[a-f\d]{40}$/;

export function parseCriticalOtaNotification(input: unknown): CriticalOtaNotification | null {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return null;
  const announcement = input as Record<string, unknown>;
  if (
    announcement.schemaVersion !== 1 ||
    (announcement.platform !== 'ios' && announcement.platform !== 'android') ||
    typeof announcement.runtimeVersion !== 'string' ||
    !OTA_RUNTIME_VERSION.test(announcement.runtimeVersion) ||
    typeof announcement.updateId !== 'string' ||
    !OTA_UPDATE_UUID.test(announcement.updateId) ||
    typeof announcement.publishedAt !== 'string'
  )
    return null;
  const publishedMs = Date.parse(announcement.publishedAt);
  if (!Number.isFinite(publishedMs) || new Date(publishedMs).toISOString() !== announcement.publishedAt) return null;
  return {
    schemaVersion: 1,
    platform: announcement.platform,
    runtimeVersion: announcement.runtimeVersion,
    updateId: announcement.updateId,
    publishedAt: announcement.publishedAt,
  };
}

export function criticalOtaEnvironment(platform: 'ios' | 'android', runtimeVersion: string): string {
  if (!OTA_RUNTIME_VERSION.test(runtimeVersion)) throw new Error('Invalid critical OTA runtime');
  return `mobile-critical-ota-${platform}-${runtimeVersion}`;
}
