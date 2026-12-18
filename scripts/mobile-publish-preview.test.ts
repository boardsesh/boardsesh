import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { publishSelfHostedPlatformWithRetry } from './lib/mobile-publish-retry';
import { exportAndPublishOta } from './lib/ota-archive';
import { main } from './mobile-publish';

vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  execFileSync: vi.fn(() => 'a'.repeat(40)),
  spawnSync: vi.fn(() => ({ status: 0 })),
}));
vi.mock('./lib/mobile-publish-retry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/mobile-publish-retry')>()),
  publishSelfHostedPlatformWithRetry: vi.fn(),
}));
vi.mock('./lib/ota-archive', () => ({
  exportAndPublishOta: vi.fn(),
  publishEasExports: vi.fn(),
}));

function publish(branch: string) {
  return main(['--channel', branch, '--platform', 'ios', '--message', 'test']);
}

describe('self-hosted source map policy', () => {
  beforeEach(() => {
    vi.stubEnv('EXPO_UPDATES_URL', 'https://updates.example/manifest');
    vi.stubEnv('EOO_TOKEN', 'example');
    vi.stubEnv('OTA_EXPECT_RUNTIME_VERSION', undefined);
    vi.stubEnv('OTA_PREVIEW_RECEIPT_PATH', undefined);
    vi.stubEnv('GITHUB_ACTIONS', undefined);
    vi.stubEnv('SENTRY_AUTH_TOKEN', undefined);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it.each([undefined, 'local-token'])('isolates numbered PR previews with a Sentry token of %s', async (token) => {
    vi.stubEnv('SENTRY_AUTH_TOKEN', token);
    vi.mocked(publishSelfHostedPlatformWithRetry).mockResolvedValue({
      platform: 'ios',
      success: true,
      attempts: 1,
      failureKind: null,
      noChange: false,
    });
    await expect(publish('pr-5915')).resolves.toBe(0);
    const [invocation] = vi.mocked(publishSelfHostedPlatformWithRetry).mock.calls[0];
    expect(invocation.args).toContain('pr-5915');
    expect(invocation.env).not.toHaveProperty('SENTRY_AUTH_TOKEN');
    expect(exportAndPublishOta).not.toHaveBeenCalled();
  });

  it.each(['production', 'pr-staging', 'pr-0', 'pr-5915-extra'])(
    'requires Sentry before exporting %s',
    async (branch) => {
      await expect(publish(branch)).rejects.toThrow('SENTRY_AUTH_TOKEN is required');
      expect(publishSelfHostedPlatformWithRetry).not.toHaveBeenCalled();
      expect(exportAndPublishOta).not.toHaveBeenCalled();
    },
  );
});
