import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ConfigContext } from 'expo/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import createExpoConfig from '../../app.config';

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('iCloud', () => {
  // Any variable that decided this would give the build and the over-the-air update two fingerprints.
  it('is on in every build, for real data', () => {
    vi.stubEnv('TAILSCALE_HOSTS', '');
    const config = createExpoConfig({
      config: { name: 'Boardsesh', slug: 'boardsesh' },
      projectRoot: fileURLToPath(new URL('../..', import.meta.url)),
    } as ConfigContext);
    expect(config.ios?.usesIcloudStorage).toBe(true);
    expect(config.plugins).toContainEqual(['expo-document-picker', { iCloudContainerEnvironment: 'Production' }]);
  });

  // Expo makes the container's name from the bundle id.
  it('uses one container in the app and in the signing check', () => {
    const container = 'iCloud.com.boardsesh.app';
    expect(read('../../modules/attempt-storage/ios/AttemptCloud.swift')).toContain(`"${container}"`);
    expect(read('../../../../.github/workflows/ios-testflight-rn.yml')).toContain(container.replaceAll('.', '\\.'));
  });
});
