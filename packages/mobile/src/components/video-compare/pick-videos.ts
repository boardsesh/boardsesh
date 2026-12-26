import {
  getPendingResultAsync,
  launchImageLibraryAsync,
  UIImagePickerPreferredAssetRepresentationMode,
  UIImagePickerPresentationStyle,
} from 'expo-image-picker';
import { AppState, Platform } from 'react-native';
import { markVideosPicked } from '../../lib/picked-videos';
import { onceSharedVideoOpens } from '../../lib/share-video/shared-video-store';
import { discardVideo } from '../../lib/video-compare/comparison-store';

export type PickOptions = {
  /** On an iPhone, without the edge of the screen underneath, and closed by its own Cancel only. */
  isFullScreen?: boolean;
  /** Asked right before the picker opens, which on Android can be long after the tap. */
  isWanted?: () => boolean;
  /** Ends the pick without a video. A video that it still brings later is deleted. Returns how to stop listening. */
  onceOver?: (over: () => void) => () => void;
};

/** Nobody goes back in a picker this fast. */
const TURNED_DOWN_WITHIN_MS = 300;

function appIsInFront(): Promise<void> {
  if (AppState.currentState === 'active') {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const listening = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        listening.remove();
        resolve();
      }
    });
  });
}

/**
 * When the picker can open at once. Android copies a picked video in the same line that its picker is opened
 * from, also when nobody waits for that copy any more. A picker that is asked for meanwhile opens after it,
 * wherever the climber is by then, and can't be called back. An iPhone copies next to an open picker.
 */
export async function pickerIsFree(): Promise<void> {
  if (Platform.OS !== 'android') {
    return;
  }
  // Asked for its place in that line. It has an answer only for a pick that outlived the app itself.
  const lost = await getPendingResultAsync().catch(() => null);
  if (lost && 'assets' in lost) {
    lost.assets?.forEach(({ uri }) => discardVideo(uri));
  }
  await appIsInFront();
}

async function launch(most: 1 | 2 | 10 | 50, isFullScreen: boolean) {
  const open = async () => {
    const { assets } = await launchImageLibraryAsync({
      mediaTypes: ['videos'],
      allowsMultipleSelection: most > 1,
      selectionLimit: most,
      orderedSelection: true,
      // As it was filmed. The default makes a compatible copy first, which takes about as long as the video.
      preferredAssetRepresentationMode: UIImagePickerPreferredAssetRepresentationMode.Current,
      ...(isFullScreen ? { presentationStyle: UIImagePickerPresentationStyle.OVER_FULL_SCREEN } : null),
    });
    return (assets ?? []).slice(0, most);
  };
  const askedAt = performance.now();
  const assets = await open();
  // Android can restart the app's screen behind its picker. That pick never gets an answer, and the next one is
  // turned down at once, as if the climber went back. The one after that opens again.
  const isTurnedDown =
    Platform.OS === 'android' && assets.length === 0 && performance.now() - askedAt < TURNED_DOWN_WITHIN_MS;
  return isTurnedDown ? open() : assets;
}

/**
 * The phone's own picker, for one video, a pair or a batch of attempts. The files come back as copies in the app's cache.
 *
 * None come back when the climber went back, or when another app shared a video meanwhile. iOS closes the
 * picker for the screen of that one without telling anybody, so whoever asked would wait for ever. This pick
 * is over then: a video that it still brings later is deleted, and never opens on top of the shared one.
 */
export async function pickVideos(
  most: 1 | 2 | 10 | 50,
  { isFullScreen = false, isWanted, onceOver }: PickOptions = {},
) {
  markVideosPicked();
  let isOver = false;
  const stops: (() => void)[] = [];
  const over = new Promise<null>((resolve) => {
    const end = () => {
      isOver = true;
      resolve(null);
    };
    stops.push(onceSharedVideoOpens(end));
    if (onceOver) {
      stops.push(onceOver(end));
    }
  });
  const pick = async () => {
    if (Platform.OS === 'android') {
      await pickerIsFree();
    }
    return isOver || isWanted?.() === false ? [] : launch(most, isFullScreen);
  };
  const picked = pick();
  const assets = await Promise.race([picked, over]).finally(() => stops.forEach((stop) => stop()));
  if (assets === null) {
    void picked.then(
      (late) => late.forEach(({ uri }) => discardVideo(uri)),
      () => {},
    );
  }
  return assets ?? [];
}
