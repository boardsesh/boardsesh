import Constants from 'expo-constants';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { AppState, PermissionsAndroid, Platform } from 'react-native';

type InstagramEditor = 'story' | 'reel';
type InstagramArtwork = {
  action: InstagramEditor | 'save';
  imageUri: string;
  sticker: boolean;
  videoUri?: string;
  /** Plain text for the climber to paste into their Reel caption. */
  caption?: string;
};

type ReelVideo = {
  /**
   * A `file://` copy in our cache directory. The native side refuses anything else.
   * Meta asks for 3 to 60 seconds, and under 50 MB on iOS, where the whole file goes
   * through the clipboard. Nothing here checks that, so trim or export first.
   */
  videoUri: string;
  /** A transparent PNG in the same cache. Leave it out to open Reels with the video alone. */
  stickerUri?: string;
  /** Plain text for the climber to paste into their Reel caption. */
  caption?: string;
};

type InstagramShareModule = {
  isAvailable(action: InstagramEditor): Promise<boolean>;
  save(imageUri: string): Promise<void>;
  // A video means Reel. Stories take a background card or a standalone sticker.
  open(appId: string, imageUri: string, sticker: boolean, videoUri: string | null): Promise<void>;
  openReelWithCaption?(appId: string, imageUri: string, videoUri: string, caption: string): Promise<void>;
  openReel?(appId: string, videoUri: string, stickerUri: string | null, caption: string | null): Promise<void>;
};

const native = requireOptionalNativeModule<InstagramShareModule>('BoardseshInstagramShare');
const appId: unknown = Constants.expoConfig?.extra?.instagramAppId;
const instagramAppId = typeof appId === 'string' && /^\d+$/.test(appId) ? appId : null;

/** A pre-upgrade binary can still offer the existing Share and Copy link actions. */
export function hasInstagramShareModule(): boolean {
  return native != null;
}

export async function isInstagramAvailable(action: InstagramEditor): Promise<boolean> {
  if (!native || !instagramAppId) {
    return false;
  }
  try {
    return await native.isAvailable(action);
  } catch {
    return false;
  }
}

/** A regular Reel handoff on older iOS builds would overwrite the copied caption. */
export async function isBetaReelAvailable(): Promise<boolean> {
  return typeof native?.openReelWithCaption === 'function' && isInstagramAvailable('reel');
}

/** Resolves on editor launch or completed file save. Only Instagram knows whether a post was published. */
export async function shareInstagramArtwork({
  action,
  imageUri,
  sticker,
  videoUri,
  caption,
}: InstagramArtwork): Promise<void> {
  if (!native) {
    throw new Error('Instagram sharing requires a newer native build');
  }
  if (action === 'save') {
    // MediaStore allows adding our own files without a storage prompt since Android 10.
    if (Platform.OS === 'android' && Platform.Version < 29) {
      const status = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE);
      if (status !== PermissionsAndroid.RESULTS.GRANTED) {
        throw new Error('Photo save permission denied');
      }
    }
    return native.save(imageUri);
  }
  if (!instagramAppId) {
    throw new Error('Unavailable Instagram app ID');
  }
  if (action === 'story') {
    return native.open(instagramAppId, imageUri, sticker, null);
  }
  if (!sticker || !videoUri) {
    throw new Error('Reels require a video and sticker');
  }
  if (caption) {
    if (typeof native.openReelWithCaption !== 'function') {
      throw new Error('Reel captions require a newer native build');
    }
    return native.openReelWithCaption(instagramAppId, imageUri, videoUri, caption);
  }
  return native.open(instagramAppId, imageUri, sticker, videoUri);
}

/** False without Instagram, and on store builds from before a Reel could go without a sticker. */
export async function isReelVideoAvailable(): Promise<boolean> {
  return typeof native?.openReel === 'function' && isInstagramAvailable('reel');
}

/**
 * Opens Instagram's Reels editor with a video. 'opened' doesn't mean posted.
 * The optional check can reject a stale copy after the asynchronous availability check.
 */
export async function openReelVideo(
  { videoUri, stickerUri, caption }: ReelVideo,
  signal?: AbortSignal,
  verifySource?: () => Promise<void>,
): Promise<'opened' | 'unavailable'> {
  if (!native?.openReel || !instagramAppId || !(await isInstagramAvailable('reel'))) {
    return 'unavailable';
  }
  // Either check can outlast the editor or another screen lock.
  const active = () => !signal?.aborted && AppState.currentState === 'active';
  if (!active()) {
    return 'unavailable';
  }
  if (verifySource) {
    // A trip to Photos can begin and end while the archive is checking the old metadata.
    let interrupted = false;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        interrupted = true;
      }
    });
    try {
      await verifySource();
    } finally {
      subscription.remove();
    }
    if (interrupted || !active()) {
      return 'unavailable';
    }
  }
  await native.openReel(instagramAppId, videoUri, stickerUri ?? null, caption || null);
  return 'opened';
}
