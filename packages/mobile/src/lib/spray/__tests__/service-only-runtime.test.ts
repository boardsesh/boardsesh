import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import buildExpoConfig from '../../../../app.config';

describe('service-only spray recognition native contract', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('removes local inference without losing camera access', () => {
    const manifest = JSON.parse(readFileSync(new URL('../../../../package.json', import.meta.url), 'utf8'));
    const config = readFileSync(new URL('../../../../app.config.ts', import.meta.url), 'utf8');
    expect(manifest.name).toBe('@boardsesh/mobile');
    expect(existsSync(new URL('../../spray/wall-photo.ts', import.meta.url))).toBe(true);
    expect(manifest.dependencies).not.toHaveProperty('onnxruntime-react-native');
    expect(manifest.dependencies).not.toHaveProperty('jpeg-js');
    expect(manifest.dependencies).not.toHaveProperty('@boardsesh/hold-detection');
    expect(config).not.toContain('com.apple.developer.kernel.increased-memory-limit');
    vi.stubEnv('TAILSCALE_HOSTS', '');
    const projectRoot = fileURLToPath(new URL('../../../../', import.meta.url));
    const expo = buildExpoConfig({ config: {}, projectRoot } as Parameters<typeof buildExpoConfig>[0]);
    for (const plugin of ['expo-image-picker', 'expo-camera']) {
      expect(expo.plugins).toContainEqual([
        plugin,
        expect.objectContaining({ cameraPermission: expect.stringMatching(/\S/) }),
      ]);
    }
    expect(expo.android?.permissions).toContain('CAMERA');
    expect(existsSync(new URL('../../hold-detection/onnx-runtime.ts', import.meta.url))).toBe(false);
    expect(existsSync(new URL('../../hold-detection/model-store.ts', import.meta.url))).toBe(false);
    expect(existsSync(new URL('../../../../react-native.config.js', import.meta.url))).toBe(false);
  });
});
