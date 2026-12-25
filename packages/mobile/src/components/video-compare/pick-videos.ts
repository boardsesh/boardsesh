import {
  launchImageLibraryAsync,
  UIImagePickerPreferredAssetRepresentationMode,
  UIImagePickerPresentationStyle,
} from 'expo-image-picker';
import { Platform } from 'react-native';
import { markVideosPicked } from '../../lib/picked-videos';
import { onceSharedVideoOpens } from '../../lib/share-video/shared-video-store';
import { discardVideo } from '../../lib/video-compare/comparison-store';

type PickOptions = {
  /** On an iPhone, without the edge of the screen underneath, and closed by its own Cancel only. */
  isFullScreen?: boolean;
};

let copying: Promise<unknown> | null = null;

/**
 * Until when Android's picker won't open. It copies what was picked before it takes another pick, also when
 * nobody waits for that copy any more, and meanwhile it answers as if the climber went back.
 */
export const pickerIsBusy = (): Promise<unknown> | null => copying;

async function launch(most: 1 | 2, isFullScreen: boolean, isOver: () => boolean) {
  while (copying) {
    await copying;
  }
  if (isOver()) {
    return [];
  }
  const picking = launchImageLibraryAsync({
    mediaTypes: ['videos'],
    allowsMultipleSelection: most > 1,
    selectionLimit: most,
    orderedSelection: true,
    // As it was filmed. The default makes a compatible copy first, which takes about as long as the video.
    preferredAssetRepresentationMode: UIImagePickerPreferredAssetRepresentationMode.Current,
    ...(isFullScreen ? { presentationStyle: UIImagePickerPresentationStyle.OVER_FULL_SCREEN } : null),
  });
  if (Platform.OS === 'android') {
    const done = () => {
      copying = null;
    };
    copying = picking.then(done, done);
  }
  const { assets } = await picking;
  return (assets ?? []).slice(0, most);
}

/**
 * The phone's own picker, for one or two videos. The files come back as copies in the app's cache.
 *
 * None come back when the climber went back, or when another app shared a video meanwhile. iOS closes the
 * picker for the screen of that one without telling anybody, so whoever asked would wait for ever. This pick
 * is over then: a video that it still brings later is deleted, and never opens on top of the shared one.
 */
export async function pickVideos(most: 1 | 2, { isFullScreen = false }: PickOptions = {}) {
  markVideosPicked();
  let wasShared = false;
  let stop = () => {};
  const isOver = new Promise<null>((resolve) => {
    stop = onceSharedVideoOpens(() => {
      wasShared = true;
      resolve(null);
    });
  });
  const picked = launch(most, isFullScreen, () => wasShared);
  const assets = await Promise.race([picked, isOver]).finally(() => stop());
  if (assets === null) {
    void picked.then(
      (late) => late.forEach(({ uri }) => discardVideo(uri)),
      () => {},
    );
  }
  return assets ?? [];
}
