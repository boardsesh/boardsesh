import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  classifyInstallSource,
  type NativeInstallSource,
} from '../../../modules/install-source/src/classify-install-source';

const nativeState = vi.hoisted(() => ({
  platform: 'android',
  module: null as { getInstallSource: () => Promise<NativeInstallSource | null> } | null,
  requireOptionalNativeModule: vi.fn(),
}));

vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return nativeState.platform;
    },
  },
}));
vi.mock('expo-modules-core', () => ({
  requireOptionalNativeModule: (name: string) => {
    nativeState.requireOptionalNativeModule(name);
    return nativeState.module;
  },
}));

const playInstaller = 'com.android.vending';
const fileInstaller = 'com.google.android.packageinstaller';

function source(overrides: Partial<NativeInstallSource> = {}): NativeInstallSource {
  return { installingPackageName: null, initiatingPackageName: null, packageSource: null, ...overrides };
}

describe('installation-source classification', () => {
  it('leaves absent metadata unknown rather than inferring sideloading', () => {
    expect(classifyInstallSource(null)).toBeNull();
    expect(classifyInstallSource(source())).toBeNull();
  });

  it.each([null, 'unspecified', 'store'] as const)('recognizes a Play installer with source %s', (packageSource) => {
    expect(classifyInstallSource(source({ installingPackageName: playInstaller, packageSource }))).toBe('google-play');
  });

  it('recognizes matching Play installer and initiator identities', () => {
    expect(
      classifyInstallSource(
        source({
          installingPackageName: playInstaller,
          initiatingPackageName: playInstaller,
          packageSource: 'store',
        }),
      ),
    ).toBe('google-play');
  });

  it.each(['local-file', 'downloaded-file'] as const)('recognizes affirmative %s metadata', (packageSource) => {
    expect(classifyInstallSource(source({ installingPackageName: fileInstaller, packageSource }))).toBe(
      'sideloaded-apk',
    );
    expect(classifyInstallSource(source({ packageSource }))).toBe('sideloaded-apk');
  });

  it.each([null, 'unspecified', 'other', 'store'] as const)(
    'does not infer APK installation from %s',
    (packageSource) => {
      expect(classifyInstallSource(source({ installingPackageName: fileInstaller, packageSource }))).toBeNull();
      expect(classifyInstallSource(source({ packageSource }))).toBeNull();
    },
  );

  it('does not call another store Google Play', () => {
    expect(
      classifyInstallSource(source({ installingPackageName: 'com.amazon.venezia', packageSource: 'store' })),
    ).toBeNull();
  });

  it.each(['local-file', 'downloaded-file', 'other'] as const)(
    'hides conflicting Play and %s metadata',
    (packageSource) => {
      expect(classifyInstallSource(source({ installingPackageName: playInstaller, packageSource }))).toBeNull();
      expect(classifyInstallSource(source({ initiatingPackageName: playInstaller, packageSource }))).toBeNull();
    },
  );

  it('hides differing Play and non-Play installer identities', () => {
    expect(
      classifyInstallSource(
        source({
          installingPackageName: playInstaller,
          initiatingPackageName: fileInstaller,
          packageSource: 'store',
        }),
      ),
    ).toBeNull();
    expect(
      classifyInstallSource(
        source({
          installingPackageName: fileInstaller,
          initiatingPackageName: playInstaller,
          packageSource: 'store',
        }),
      ),
    ).toBeNull();
  });

  it('does not infer Play from the initiator when the installer is missing', () => {
    expect(classifyInstallSource(source({ initiatingPackageName: playInstaller }))).toBeNull();
  });
});

beforeEach(() => {
  nativeState.platform = 'android';
  nativeState.module = null;
  nativeState.requireOptionalNativeModule.mockClear();
  vi.resetModules();
});

describe('optional installation-source bridge', () => {
  it('returns unknown on older binaries without the native bridge', async () => {
    const { getInstallSource } = await import('../../../modules/install-source/src');
    await expect(getInstallSource()).resolves.toBeNull();
    expect(nativeState.requireOptionalNativeModule).toHaveBeenCalledWith('InstallSource');
  });

  it.each(['ios', 'web'])('never resolves the Android bridge on %s', async (platform) => {
    nativeState.platform = platform;
    const { getInstallSource } = await import('../../../modules/install-source/src');
    await expect(getInstallSource()).resolves.toBeNull();
    expect(nativeState.requireOptionalNativeModule).not.toHaveBeenCalled();
  });

  it('classifies metadata returned by the native bridge', async () => {
    nativeState.module = { getInstallSource: vi.fn().mockResolvedValue(source({ packageSource: 'downloaded-file' })) };
    const { getInstallSource } = await import('../../../modules/install-source/src');
    await expect(getInstallSource()).resolves.toBe('sideloaded-apk');
  });

  it('returns unknown when Android cannot read installation metadata', async () => {
    nativeState.module = { getInstallSource: vi.fn().mockResolvedValue(null) };
    const { getInstallSource } = await import('../../../modules/install-source/src');
    await expect(getInstallSource()).resolves.toBeNull();
  });

  it('returns unknown on a rejected native call', async () => {
    nativeState.module = { getInstallSource: vi.fn().mockRejectedValue(new Error('Package lookup unavailable')) };
    const { getInstallSource } = await import('../../../modules/install-source/src');
    await expect(getInstallSource()).resolves.toBeNull();
  });
});
