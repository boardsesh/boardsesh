import { Platform } from 'react-native';
import { useTranslation } from 'react-i18next';

/** What a climber reads while the phone hands over the video they picked. It never says how far it is. */
export function useGettingWords(): { line: string; why: string } {
  const { t } = useTranslation('video');
  // Only an iPhone has one app for photos, with some of them in iCloud.
  return Platform.OS === 'ios'
    ? { line: t('post.gettingFromPhotos'), why: t('post.gettingLongFromPhotos') }
    : { line: t('post.getting'), why: t('post.gettingLong') };
}
