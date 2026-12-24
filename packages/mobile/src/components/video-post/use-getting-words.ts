import { Platform } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useVideoPosting } from './video-posting';

export type GettingWords = {
  /** Fits one line, in the place of a count or a question. */
  line: string;
  /** Once it takes long. Up to three lines. */
  whyLong: string | null;
};

/**
 * What a climber reads while the phone hands over the video they picked. The picker is gone by then and
 * says nothing about how far it is. Null when nothing is on its way.
 */
export function useGettingWords(): GettingWords | null {
  const { t } = useTranslation('video');
  const posting = useVideoPosting();
  if (!posting?.picking) {
    return null;
  }
  // Only an iPhone has one app for photos, with some of them in iCloud.
  const isIPhone = Platform.OS === 'ios';
  const why = () => (isIPhone ? t('post.gettingLongFromPhotos') : t('post.gettingLong'));
  return {
    line: isIPhone ? t('post.gettingFromPhotos') : t('post.getting'),
    whyLong: posting.takesLong ? why() : null,
  };
}
