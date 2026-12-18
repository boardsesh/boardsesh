import { beforeEach, describe, expect, it, vi } from 'vitest';

const { linked, native, extra, permission, platform } = vi.hoisted(() => ({
  linked: { current: true, canCopyCaption: true },
  native: { open: vi.fn(), openReelWithCaption: vi.fn(), save: vi.fn(), isAvailable: vi.fn() },
  extra: { instagramAppId: '123456789' },
  permission: vi.fn(),
  platform: { OS: 'ios', Version: 26 },
}));
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra } } }));
vi.mock('expo-modules-core', () => ({
  requireOptionalNativeModule: (name: string) => {
    if (!linked.current || name !== 'BoardseshInstagramShare') {
      return null;
    }
    return linked.canCopyCaption ? native : { ...native, openReelWithCaption: undefined };
  },
}));
vi.mock('react-native', () => ({
  Platform: platform,
  PermissionsAndroid: {
    PERMISSIONS: { WRITE_EXTERNAL_STORAGE: 'android.permission.WRITE_EXTERNAL_STORAGE' },
    request: permission,
    RESULTS: { GRANTED: 'granted' },
  },
}));

const imageUri = 'file:///cache/sticker.png';
const videoUri = 'file:///cache/clip.mp4';
const betaReel = { action: 'reel', imageUri, sticker: true, videoUri, caption: 'Élan 🧗\nV5 · 40°' } as const;

describe('Instagram sharing bridge', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
    linked.current = true;
    linked.canCopyCaption = true;
    platform.OS = 'ios';
    platform.Version = 26;
    extra.instagramAppId = '123456789';
    native.isAvailable.mockResolvedValue(true);
  });

  it('leaves pre-upgrade binaries usable', async () => {
    linked.current = false;
    const bridge = await import('../instagram-share');
    expect(bridge.hasInstagramShareModule()).toBe(false);
    expect(await bridge.isInstagramAvailable('story')).toBe(false);
    expect(await bridge.isInstagramAvailable('reel')).toBe(false);
    expect(await bridge.isBetaReelAvailable()).toBe(false);
    await expect(bridge.shareInstagramArtwork({ action: 'save', imageUri, sticker: true })).rejects.toThrow();
  });

  it('keeps the original Reel path on builds without clipboard support', async () => {
    linked.canCopyCaption = false;
    const bridge = await import('../instagram-share');
    expect(await bridge.isInstagramAvailable('reel')).toBe(true);
    expect(await bridge.isBetaReelAvailable()).toBe(false);
    await expect(bridge.shareInstagramArtwork(betaReel)).rejects.toThrow('newer native build');
    expect(native.open).not.toHaveBeenCalled();
    await bridge.shareInstagramArtwork({ action: 'reel', imageUri, sticker: true, videoUri });
    expect(native.open).toHaveBeenCalledWith(extra.instagramAppId, imageUri, true, videoUri);
  });

  it('offers the clipboard handoff only when the Reel editor is available', async () => {
    const bridge = await import('../instagram-share');
    native.isAvailable.mockResolvedValueOnce(false);
    expect(await bridge.isBetaReelAvailable()).toBe(false);
    expect(native.isAvailable).toHaveBeenCalledWith('reel');
    expect(await bridge.isBetaReelAvailable()).toBe(true);
    await bridge.shareInstagramArtwork(betaReel);
    expect(native.openReelWithCaption).toHaveBeenCalledWith(extra.instagramAppId, imageUri, videoUri, betaReel.caption);
    expect(native.open).not.toHaveBeenCalled();
  });

  it('never copies a caption for a missing clip or sticker, Stories or saved images', async () => {
    const bridge = await import('../instagram-share');
    await expect(bridge.shareInstagramArtwork({ ...betaReel, videoUri: '' })).rejects.toThrow('require');
    await expect(bridge.shareInstagramArtwork({ ...betaReel, sticker: false })).rejects.toThrow('require');
    await bridge.shareInstagramArtwork({ ...betaReel, action: 'story' });
    await bridge.shareInstagramArtwork({ ...betaReel, action: 'save' });
    expect(native.openReelWithCaption).not.toHaveBeenCalled();
  });

  it('checks each Instagram editor independently', async () => {
    native.isAvailable.mockImplementation(async (action: string) => action === 'story');
    const { isInstagramAvailable } = await import('../instagram-share');
    expect(await isInstagramAvailable('story')).toBe(true);
    expect(await isInstagramAvailable('reel')).toBe(false);
    expect(native.isAvailable.mock.calls).toEqual([['story'], ['reel']]);
  });

  it('saves even when Instagram is missing', async () => {
    native.isAvailable.mockRejectedValueOnce(new Error('no editor'));
    const bridge = await import('../instagram-share');
    expect(bridge.hasInstagramShareModule()).toBe(true);
    expect(await bridge.isInstagramAvailable('story')).toBe(false);
    await bridge.shareInstagramArtwork({ action: 'save', imageUri, sticker: true });
    expect(native.save).toHaveBeenCalledWith(imageUri);
    expect(native.open).not.toHaveBeenCalled();
    expect(permission).not.toHaveBeenCalled();
  });

  it('rejects an invalid app ID before handoff', async () => {
    extra.instagramAppId = 'invalid';
    const bridge = await import('../instagram-share');
    expect(await bridge.isBetaReelAvailable()).toBe(false);
    expect(await bridge.isInstagramAvailable('reel')).toBe(false);
    await expect(bridge.shareInstagramArtwork({ action: 'story', imageUri, sticker: false })).rejects.toThrow();
    expect(native.open).not.toHaveBeenCalled();
  });

  it.each([true, false])('passes a Story layer without stale Reel footage (sticker=%s)', async (sticker) => {
    const bridge = await import('../instagram-share');
    expect(await bridge.isInstagramAvailable('story')).toBe(true);
    await bridge.shareInstagramArtwork({ action: 'story', imageUri, sticker, videoUri });
    expect(native.open).toHaveBeenCalledWith(extra.instagramAppId, imageUri, sticker, null);
    expect(permission).not.toHaveBeenCalled();
  });

  it('requires both the Reel clip and the transparent sticker', async () => {
    const bridge = await import('../instagram-share');
    await expect(bridge.shareInstagramArtwork({ action: 'reel', imageUri, sticker: true })).rejects.toThrow();
    await expect(
      bridge.shareInstagramArtwork({ action: 'reel', imageUri, sticker: false, videoUri }),
    ).rejects.toThrow();
    expect(native.open).not.toHaveBeenCalled();
    await bridge.shareInstagramArtwork({ action: 'reel', imageUri, sticker: true, videoUri });
    expect(native.open).toHaveBeenCalledWith(extra.instagramAppId, imageUri, true, videoUri);
  });

  it('only requests storage permission on Android versions before scoped storage', async () => {
    const { shareInstagramArtwork } = await import('../instagram-share');
    platform.OS = 'android';
    platform.Version = 28;
    permission.mockResolvedValueOnce('denied').mockResolvedValueOnce('granted');
    const save = () => shareInstagramArtwork({ action: 'save', imageUri, sticker: false });
    await expect(save()).rejects.toThrow('permission');
    expect(native.save).not.toHaveBeenCalled();
    await save();
    expect(permission).toHaveBeenCalledWith('android.permission.WRITE_EXTERNAL_STORAGE');
    platform.Version = 29;
    await save();
    expect(permission).toHaveBeenCalledTimes(2);
    expect(native.save).toHaveBeenCalledTimes(2);
  });
});
