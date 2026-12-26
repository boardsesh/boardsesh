import { Platform } from 'react-native';
import { videoLibrary } from '../../../modules/video-intake/src/library';

/** Before Android 10 saving a video to the phone takes access to everything on it. */
const firstAndroid = 29;

/** Whether what is filmed here goes to the climber's photos. */
export function filmsGoToPhotos(): boolean {
  return videoLibrary !== null && (Platform.OS === 'ios' || Number(Platform.Version) >= firstAndroid);
}
