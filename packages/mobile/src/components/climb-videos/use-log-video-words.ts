import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { LogVideos } from '../../lib/climb-videos/log-videos';
import { useVideoWords } from './use-video-words';

export type LogVideoWords = {
  /**
   * The number of videos, private clips, the log audience, and progress for a single video.
   */
  label: string;
  /** What the tap does. */
  action: string;
  /** Both, for a picture that is a button of its own. */
  button: string;
};

/** What a screen reader says about the picture on a log. */
export function useLogVideoWords(): (videos: LogVideos) => LogVideoWords {
  const { t } = useTranslation('video');
  const words = useVideoWords();
  return useCallback(
    (videos) => {
      const { front, total, privateCount } = videos;
      const count = () => {
        const all = t('log.videos', { count: total });
        if (privateCount === 0) {
          return all;
        }
        return privateCount === total
          ? t('log.privateVideos', { count: total })
          : t('log.somePrivate', { count: privateCount, videos: all });
      };
      const progress = total === 1 && front.kind === 'posted' ? words(front.video)?.spoken : null;
      let logAudience = null;
      if (videos.audience === 'only_me') {
        logAudience = t('post.privateLog');
      } else if (videos.audience === 'followers') {
        logAudience = t('post.followers');
      }
      const label = [count(), logAudience, progress].filter(Boolean).join(', ');
      const action = total === 1 ? t('log.play') : t('log.show');
      return { label, action, button: [action, label].join(', ') };
    },
    [t, words],
  );
}
