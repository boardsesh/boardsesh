import { launchImageLibraryAsync, UIImagePickerPreferredAssetRepresentationMode } from 'expo-image-picker';
import { markVideosPicked } from '../../lib/picked-videos';
import { onceSharedVideoOpens } from '../../lib/share-video/shared-video-store';
import { discardVideo } from '../../lib/video-compare/comparison-store';

/**
 * The phone's own picker, for one or two videos. The files come back as copies in the app's cache.
 *
 * None come back when the climber went back, or when another app shared a video meanwhile. iOS closes the
 * picker for the screen of that one without telling anybody, so whoever asked would wait for ever. This pick
 * is over then: a video that it still brings later is deleted, and never opens on top of the shared one.
 */
export async function pickVideos(most: 1 | 2) {
  markVideosPicked();
  const picked = launchImageLibraryAsync({
    mediaTypes: ['videos'],
    allowsMultipleSelection: most > 1,
    selectionLimit: most,
    orderedSelection: true,
    // As it was filmed. The default makes a compatible copy first, which takes about as long as the video.
    preferredAssetRepresentationMode: UIImagePickerPreferredAssetRepresentationMode.Current,
  }).then(({ assets }) => (assets ?? []).slice(0, most));
  let stop = () => {};
  const isOver = new Promise<null>((resolve) => {
    stop = onceSharedVideoOpens(() => resolve(null));
  });
  const assets = await Promise.race([picked, isOver]).finally(() => stop());
  if (assets === null) {
    void picked.then(
      (late) => late.forEach(({ uri }) => discardVideo(uri)),
      () => {},
    );
  }
  return assets ?? [];
}
