import { launchImageLibraryAsync, UIImagePickerPreferredAssetRepresentationMode } from 'expo-image-picker';
import { markVideosPicked } from '../../lib/picked-videos';

/** The phone's own picker, for one or two videos. The files come back as copies in the app's cache. */
export async function pickVideos(most: 1 | 2) {
  markVideosPicked();
  const { assets } = await launchImageLibraryAsync({
    mediaTypes: ['videos'],
    allowsMultipleSelection: most > 1,
    selectionLimit: most,
    orderedSelection: true,
    // As it was filmed. The default makes a compatible copy first, which takes about as long as the video.
    preferredAssetRepresentationMode: UIImagePickerPreferredAssetRepresentationMode.Current,
  });
  return (assets ?? []).slice(0, most);
}
