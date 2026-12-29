import { beforeEach, describe, expect, it, vi } from 'vitest';

const { linked, native, extra, permission, platform } = vi.hoisted(() => ({
  linked: { current: true, canCopyCaption: true, canOpenReel: true },
  native: { open: vi.fn(), openReelWithCaption: vi.fn(), openReel: vi.fn(), save: vi.fn(), isAvailable: vi.fn() },
  extra: { instagramAppId: '123456789' },
  permission: vi.fn(),
  platform: {
    OS: 'ios',
    Version: 26,
    currentState: 'active',
    addEventListener: vi.fn((_event: 'change', _changed: (state: string) => void) => ({ remove: vi.fn() })),
  },
}));
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra } } }));
vi.mock('expo-modules-core', () => ({
  requireOptionalNativeModule: (name: string) => {
    if (!linked.current || name !== 'BoardseshInstagramShare') {
      return null;
    }
    return {
      ...native,
      openReelWithCaption: linked.canCopyCaption ? native.openReelWithCaption : undefined,
      openReel: linked.canOpenReel ? native.openReel : undefined,
    };
  },
}));
vi.mock('react-native', () => ({
  Platform: platform,
  AppState: platform,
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
    linked.canOpenReel = true;
    platform.OS = 'ios';
    platform.currentState = 'active';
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

  it('sends a video to Reels without a sticker or caption', async () => {
    const bridge = await import('../instagram-share');
    expect(await bridge.isReelVideoAvailable()).toBe(true);
    expect(await bridge.openReelVideo({ videoUri })).toBe('opened');
    expect(native.openReel).toHaveBeenCalledWith(extra.instagramAppId, videoUri, null, null);
    // An empty caption must not replace what the climber last copied.
    await bridge.openReelVideo({ videoUri, caption: '' });
    expect(native.openReel).toHaveBeenLastCalledWith(extra.instagramAppId, videoUri, null, null);
  });

  it('adds the sticker and caption to a Reel video when given', async () => {
    const { openReelVideo } = await import('../instagram-share');
    expect(await openReelVideo({ videoUri, stickerUri: imageUri, caption: betaReel.caption })).toBe('opened');
    expect(native.openReel).toHaveBeenCalledWith(extra.instagramAppId, videoUri, imageUri, betaReel.caption);
    expect(native.open).not.toHaveBeenCalled();
    expect(native.openReelWithCaption).not.toHaveBeenCalled();
  });

  it.each([
    ['the module', () => (linked.current = false)],
    ['the method', () => (linked.canOpenReel = false)],
    ['an app ID', () => (extra.instagramAppId = 'invalid')],
    ['Instagram', () => native.isAvailable.mockResolvedValue(false)],
  ])('reports a Reel video unavailable without %s', async (_missing, remove) => {
    remove();
    const bridge = await import('../instagram-share');
    expect(await bridge.isReelVideoAvailable()).toBe(false);
    expect(await bridge.openReelVideo({ videoUri })).toBe('unavailable');
    expect(native.openReel).not.toHaveBeenCalled();
  });

  it.each(['cancel', 'lock'])(
    'stops before the native call if they %s during the availability check',
    async (action) => {
      const bridge = await import('../instagram-share');
      const controller = new AbortController();
      const opening = bridge.openReelVideo({ videoUri }, controller.signal);
      expect(native.isAvailable).toHaveBeenCalledOnce();
      if (action === 'cancel') {
        controller.abort();
      } else {
        platform.currentState = 'inactive';
      }
      expect(await opening).toBe('unavailable');
      expect(native.openReel).not.toHaveBeenCalled();
    },
  );

  it('checks the saved clip after Instagram answers and before the native call', async () => {
    const { openReelVideo } = await import('../instagram-share');
    const verify = vi.fn(async () => {
      throw new Error('Changed video');
    });
    const opening = openReelVideo({ videoUri }, undefined, verify);
    expect(native.isAvailable).toHaveBeenCalledOnce();
    expect(verify).not.toHaveBeenCalled();
    await expect(opening).rejects.toThrow('Changed video');
    expect(native.openReel).not.toHaveBeenCalled();
    expect(platform.addEventListener.mock.results[0].value.remove).toHaveBeenCalledOnce();
  });

  it('discards a check interrupted by a trip to Photos even after returning', async () => {
    const { openReelVideo } = await import('../instagram-share');
    const checking = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const opening = openReelVideo({ videoUri }, undefined, () => {
      started.resolve();
      return checking.promise;
    });
    await started.promise;
    const changed = platform.addEventListener.mock.calls[0][1];
    changed('inactive');
    changed('background');
    changed('active');
    checking.resolve();
    expect(await opening).toBe('unavailable');
    expect(native.openReel).not.toHaveBeenCalled();
    expect(platform.addEventListener.mock.results[0].value.remove).toHaveBeenCalledOnce();
    expect(await openReelVideo({ videoUri }, undefined, async () => {})).toBe('opened');
    expect(native.openReel).toHaveBeenCalledOnce();
  });

  it.each(['cancel', 'lock'])('stops if they %s while checking the saved video', async (action) => {
    const { openReelVideo } = await import('../instagram-share');
    const controller = new AbortController();
    const verify = async () => {
      if (action === 'cancel') {
        controller.abort();
      } else {
        platform.currentState = 'inactive';
      }
    };
    expect(await openReelVideo({ videoUri }, controller.signal, verify)).toBe('unavailable');
    expect(native.openReel).not.toHaveBeenCalled();
  });

  it('keeps the sticker paths working on builds that cannot send a video alone', async () => {
    linked.canOpenReel = false;
    const bridge = await import('../instagram-share');
    expect(await bridge.isBetaReelAvailable()).toBe(true);
    await bridge.shareInstagramArtwork(betaReel);
    expect(native.openReelWithCaption).toHaveBeenCalledWith(extra.instagramAppId, imageUri, videoUri, betaReel.caption);
  });

  it('rejects when Instagram is there but the video cannot be read', async () => {
    native.openReel.mockRejectedValueOnce(new Error('Cannot read local Reel video'));
    const { openReelVideo } = await import('../instagram-share');
    await expect(openReelVideo({ videoUri })).rejects.toThrow('Cannot read');
  });
});
