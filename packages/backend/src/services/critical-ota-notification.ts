import {
  criticalOtaEnvironment,
  OTA_RUNTIME_VERSION,
  OTA_UPDATE_UUID,
  parseCriticalOtaNotification,
  type CriticalOtaNotification,
} from '@boardsesh/shared-schema/critical-ota-notification';
import { githubRequest, resolveGithubRepo, resolveGithubToken } from '../lib/github-client';
import { enrichReleaseContext } from './mobile-release-status';

const CACHE_MS = 60_000;
const CACHE_LIMIT = 100;
const cache = new Map<string, { expiresAt: number; pending: Promise<CriticalOtaNotification | null> }>();

function object(input: unknown): Record<string, unknown> | null {
  return typeof input === 'object' && input !== null && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : null;
}

/** Signed manifests arrive as multipart; only a complete update part establishes the live identity. */
export function criticalManifestMatches(body: string, announcement: CriticalOtaNotification, appId: string): boolean {
  for (const part of body.split(/\r?\n--[^\r\n]+/)) {
    const content = part.includes('\r\n\r\n') ? part.slice(part.indexOf('\r\n\r\n') + 4).trim() : part.trim();
    let manifest: Record<string, unknown> | null;
    try {
      manifest = object(JSON.parse(content) as unknown);
    } catch {
      continue;
    }
    if (!manifest || manifest.launchAsset === undefined) continue;
    const extra = object(manifest.extra);
    const expoClient = object(extra?.expoClient);
    const updates = object(expoClient?.updates);
    const headers = object(updates?.requestHeaders);
    return (
      typeof manifest.id === 'string' &&
      manifest.id.toLowerCase() === announcement.updateId.toLowerCase() &&
      manifest.runtimeVersion === announcement.runtimeVersion &&
      extra?.branch === 'production' &&
      headers?.['expo-app-id'] === appId &&
      headers?.['expo-channel-name'] === 'production'
    );
  }
  return false;
}

async function readCurrent(
  platform: 'ios' | 'android',
  runtimeVersion: string,
): Promise<CriticalOtaNotification | null> {
  const configuredUrl = process.env.OTA_STATUS_URL;
  const appId = process.env.OTA_STATUS_APP_ID;
  if (!configuredUrl || !appId) return null;
  const manifestUrl = `${configuredUrl.replace(/\/manifest\/?$/, '').replace(/\/+$/, '')}/manifest`;
  if (new URL(manifestUrl).protocol !== 'https:') return null;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(null);
    }, 2_000);
  });
  const lookup = async (): Promise<CriticalOtaNotification | null> => {
    const token = await resolveGithubToken();
    controller.signal.throwIfAborted();
    const repository = resolveGithubRepo();
    const deployments = await githubRequest<Array<{ id: number; payload: unknown }>>(
      `/repos/${repository}/deployments?environment=${criticalOtaEnvironment(platform, runtimeVersion)}&per_page=10`,
      { signal: controller.signal },
      token,
    );
    if (
      !Array.isArray(deployments) ||
      deployments.some((deployment) => !Number.isSafeInteger(deployment.id) || deployment.id <= 0)
    )
      return null;
    for (const deployment of [...deployments].sort((left, right) => right.id - left.id)) {
      const statuses = await githubRequest<Array<{ state: string }>>(
        `/repos/${repository}/deployments/${deployment.id}/statuses?per_page=1`,
        { signal: controller.signal },
        token,
      );
      if (!Array.isArray(statuses)) return null;
      if (statuses[0]?.state !== 'success') continue;
      let payload = deployment.payload;
      if (typeof payload === 'string') {
        try {
          payload = JSON.parse(payload) as unknown;
        } catch {
          return null;
        }
      }
      const announcement = parseCriticalOtaNotification(payload);
      if (
        !announcement ||
        announcement.platform !== platform ||
        announcement.runtimeVersion !== runtimeVersion ||
        Date.parse(announcement.publishedAt) > Date.now()
      )
        return null;
      const response = await fetch(manifestUrl, {
        headers: {
          'expo-protocol-version': '1',
          'expo-platform': platform,
          'expo-runtime-version': runtimeVersion,
          'expo-channel-name': 'production',
          'expo-app-id': appId,
          'xprem-branch': '',
          accept: 'multipart/mixed',
        },
        signal: controller.signal,
        redirect: 'error',
      });
      if (!response.ok || !criticalManifestMatches(await response.text(), announcement, appId)) return null;
      return announcement;
    }
    return null;
  };
  try {
    return await Promise.race([lookup().catch(() => null), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/** Advisory only: no schema/network/configuration failure can block opening the app. */
export async function readCriticalOtaNotification(
  platform: 'ios' | 'android',
  runtimeVersion: string,
  runningUpdateId?: string | null,
): Promise<CriticalOtaNotification | null> {
  if (
    (platform !== 'ios' && platform !== 'android') ||
    !OTA_RUNTIME_VERSION.test(runtimeVersion) ||
    (runningUpdateId != null && !OTA_UPDATE_UUID.test(runningUpdateId))
  )
    return null;
  const key = `${platform}:${runtimeVersion}`;
  let cached = cache.get(key);
  if (!cached || cached.expiresAt <= Date.now()) {
    if (cache.size >= CACHE_LIMIT) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cached = { expiresAt: Date.now() + CACHE_MS, pending: readCurrent(platform, runtimeVersion).catch(() => null) };
    cache.set(key, cached);
  }
  const announcement = await cached.pending;
  if (!announcement || announcement.updateId.toLowerCase() === runningUpdateId?.toLowerCase()) return null;
  if (runningUpdateId) {
    // An anonymous manifest can still serve the stable control while this phone
    // runs a newer automatic canary. Require verified non-canary membership;
    // an unavailable rollout lookup must not offer older advice.
    const runningRelease = await enrichReleaseContext(
      {
        channel: 'production',
        branch: 'production',
        updateId: runningUpdateId,
        runtimeVersion,
        isEmbeddedLaunch: false,
      },
      platform,
    ).catch(() => null);
    if (runningRelease?.automaticCanary !== false) return null;
  }
  return announcement;
}

export function resetCriticalOtaNotificationCacheForTests(): void {
  cache.clear();
}
