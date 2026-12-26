import { Platform } from 'react-native';
import { videoLibrary } from '../../../modules/video-intake/src/library';
import { useFeatureFlag } from '../../providers/feature-flags-provider';

/** Before Android 10 saving a video to the phone takes access to everything on it. */
const firstAndroid = 29;

/** Whether what is filmed here goes to the climber's photos. */
export function useFilmsToPhotos(): boolean {
  const isOn = useFeatureFlag('video-links') === true;
  const canSave = Platform.OS === 'ios' || Number(Platform.Version) >= firstAndroid;
  return isOn && videoLibrary !== null && canSave;
}
