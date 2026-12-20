import { afterEach, describe, expect, it, vi } from 'vitest';

const platform = vi.hoisted(() => ({ OS: 'ios' as 'ios' | 'android' | 'web' }));
vi.mock('react-native', () => ({ Platform: platform }));

import { backgroundImageUri } from '../board-art-uri';

// What expo-updates hands expo-asset for an asset of an OTA update on iOS:
// `URL(fileURLWithPath:).absoluteString`, so the space is `%20`.
const OTA_ASSET_URI =
  'file:///var/mobile/Containers/Data/Application/0F1E/Library/Application%20Support/.expo-internal/abc.webp';

afterEach(() => {
  platform.OS = 'ios';
});

describe('backgroundImageUri', () => {
  it('turns a path cut from an OTA asset URI back into that exact URI', () => {
    // background-image-cache only strips the scheme (toFilesystemPath), so the
    // path still carries %20. With the scheme back, it decodes to the real folder.
    const path = OTA_ASSET_URI.replace(/^file:\/\//, '');
    expect(path).toContain('Application%20Support');
    expect(backgroundImageUri(path)).toBe(OTA_ASSET_URI);
  });

  it('adds the scheme to an embedded-asset path on Android too', () => {
    platform.OS = 'android';
    expect(backgroundImageUri('/data/user/0/com.boardsesh.app/cache/a.webp')).toBe(
      'file:///data/user/0/com.boardsesh.app/cache/a.webp',
    );
  });

  it('leaves a value that already has a scheme alone', () => {
    expect(backgroundImageUri(OTA_ASSET_URI)).toBe(OTA_ASSET_URI);
  });

  it('leaves a web asset URL alone, root-relative ones included', () => {
    platform.OS = 'web';
    expect(backgroundImageUri('/assets/kilter/thumbs/72.webp')).toBe('/assets/kilter/thumbs/72.webp');
  });
});
