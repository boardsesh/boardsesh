import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import {
  criticalManifestMatches,
  readCriticalOtaNotification,
  resetCriticalOtaNotificationCacheForTests,
} from '../critical-ota-notification';

const rollout = vi.hoisted(() => ({ enrich: vi.fn() }));
vi.mock('../mobile-release-status', () => ({ enrichReleaseContext: rollout.enrich }));

const github = vi.hoisted(() => ({ request: vi.fn(), token: vi.fn(async () => 'read-token') }));
vi.mock('../../lib/github-client', () => ({
  githubRequest: github.request,
  resolveGithubToken: github.token,
  resolveGithubRepo: () => 'boardsesh/boardsesh',
}));

const UPDATE_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const RUNNING_ID = '11111111-2222-4333-8444-555555555555';
const RUNTIME = 'a'.repeat(40);
const announcement = {
  schemaVersion: 1 as const,
  platform: 'ios' as const,
  runtimeVersion: RUNTIME,
  updateId: UPDATE_ID,
  publishedAt: '2026-12-08T00:00:00.000Z',
};
const manifest = {
  id: UPDATE_ID,
  runtimeVersion: RUNTIME,
  launchAsset: { hash: 'published-bundle-hash' },
  extra: {
    branch: 'production',
    expoClient: {
      updates: { requestHeaders: { 'expo-app-id': 'boardsesh', 'expo-channel-name': 'production' } },
    },
  },
};
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  resetCriticalOtaNotificationCacheForTests();
  rollout.enrich.mockReset().mockResolvedValue({ automaticCanary: false });
  github.request.mockReset();
  github.token.mockClear();
  fetchMock.mockReset().mockResolvedValue(Response.json(manifest));
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('OTA_STATUS_URL', 'https://updates.example/manifest');
  vi.stubEnv('OTA_STATUS_APP_ID', 'boardsesh');
  github.request.mockImplementation(async (path: string) =>
    path.includes('/statuses') ? [{ state: 'success' }] : [{ id: 123, payload: announcement }],
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('critical OTA notification', () => {
  it('offers only a successfully published fix still served for this runtime', async () => {
    expect(await readCriticalOtaNotification('ios', RUNTIME, RUNNING_ID)).toEqual(announcement);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://updates.example/manifest',
      expect.objectContaining({
        headers: expect.objectContaining({
          'expo-platform': 'ios',
          'expo-runtime-version': RUNTIME,
          'xprem-branch': '',
        }),
      }),
    );
    expect(await readCriticalOtaNotification('ios', RUNTIME, UPDATE_ID)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    { ...manifest, id: RUNNING_ID },
    { ...manifest, runtimeVersion: 'b'.repeat(40) },
    { ...manifest, extra: { ...manifest.extra, branch: 'pr-123' } },
    { type: 'rollBackToEmbedded' },
  ])('suppresses superseded, wrong runtime, preview and rollback responses', async (response) => {
    fetchMock.mockResolvedValue(Response.json(response));
    expect(await readCriticalOtaNotification('ios', RUNTIME, RUNNING_ID)).toBeNull();
  });

  it('suppresses a newer canary while the anonymous manifest still serves the critical control', async () => {
    rollout.enrich.mockResolvedValue({ automaticCanary: true });
    expect(await readCriticalOtaNotification('ios', RUNTIME, RUNNING_ID)).toBeNull();
    expect(rollout.enrich).toHaveBeenCalledWith(
      expect.objectContaining({ updateId: RUNNING_ID, runtimeVersion: RUNTIME }),
      'ios',
    );
    // An old/reverted canary is eligible once verified as outside the active rollout.
    rollout.enrich.mockResolvedValue({ automaticCanary: false });
    expect(await readCriticalOtaNotification('ios', RUNTIME, RUNNING_ID)).toEqual(announcement);
  });

  it.each([null, { automaticCanary: null }])('suppresses uncertain canary membership: %j', async (status) => {
    rollout.enrich.mockResolvedValue(status);
    expect(await readCriticalOtaNotification('ios', RUNTIME, RUNNING_ID)).toBeNull();
  });

  it('keeps no-ID launch advice available and suppresses failed rollout reads', async () => {
    rollout.enrich.mockRejectedValue(new Error('unavailable'));
    expect(await readCriticalOtaNotification('ios', RUNTIME, RUNNING_ID)).toBeNull();
    expect(await readCriticalOtaNotification('ios', RUNTIME, null)).toEqual(announcement);
  });

  it('does not fall back past a successful withdrawn or malformed announcement', async () => {
    github.request.mockImplementation(async (path: string) =>
      path.includes('/statuses')
        ? [{ state: 'success' }]
        : [
            { id: 124, payload: null },
            { id: 123, payload: announcement },
          ],
    );
    expect(await readCriticalOtaNotification('ios', RUNTIME, RUNNING_ID)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('skips an unfinished newer announcement and validates the last successful one', async () => {
    github.request.mockImplementation(async (path: string) => {
      if (path.includes('/124/statuses')) return [{ state: 'pending' }];
      if (path.includes('/statuses')) return [{ state: 'success' }];
      return [
        { id: 123, payload: announcement },
        { id: 124, payload: null },
      ];
    });
    expect(await readCriticalOtaNotification('ios', RUNTIME, RUNNING_ID)).toEqual(announcement);
  });

  it('suppresses wrong-platform and future announcements', async () => {
    github.request.mockResolvedValueOnce([{ id: 123, payload: { ...announcement, platform: 'android' } }]);
    expect(await readCriticalOtaNotification('ios', RUNTIME, RUNNING_ID)).toBeNull();
    resetCriticalOtaNotificationCacheForTests();
    github.request.mockResolvedValueOnce([
      { id: 123, payload: { ...announcement, publishedAt: '2999-01-01T00:00:00.000Z' } },
    ]);
    expect(await readCriticalOtaNotification('ios', RUNTIME, RUNNING_ID)).toBeNull();
  });

  it('rejects malformed identity before network access', async () => {
    expect(await readCriticalOtaNotification('ios', '../runtime', RUNNING_ID)).toBeNull();
    expect(await readCriticalOtaNotification('ios', RUNTIME, 'not-a-uuid')).toBeNull();
    expect(github.request).not.toHaveBeenCalled();
  });

  it('bounds a stalled token lookup', async () => {
    vi.useFakeTimers();
    github.token.mockImplementationOnce(() => new Promise<string>(() => {}));
    const pending = readCriticalOtaNotification('ios', RUNTIME, RUNNING_ID);
    await vi.advanceTimersByTimeAsync(2_001);
    expect(await pending).toBeNull();
  });

  it('bounds a stalled manifest response body', async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValue({ ok: true, text: () => new Promise<string>(() => {}) } as Response);
    const pending = readCriticalOtaNotification('ios', RUNTIME, RUNNING_ID);
    await vi.advanceTimersByTimeAsync(2_001);
    expect(await pending).toBeNull();
  });

  it('recognizes signed multipart manifests without treating signature metadata as an update', () => {
    const signed = `--boundary\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(manifest)}\r\n--boundary\r\nContent-Type: application/json\r\n\r\n{"signature":"test"}\r\n--boundary--`;
    expect(criticalManifestMatches(signed, announcement, 'boardsesh')).toBe(true);
    expect(criticalManifestMatches(signed, announcement, 'different-app')).toBe(false);
  });
});
