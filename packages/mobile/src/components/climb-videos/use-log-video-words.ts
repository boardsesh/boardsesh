import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { whatOpens, type LogVideos } from '../../lib/climb-videos/log-videos';
import { audienceWord } from './audience-word';
import { useVideoWords } from './use-video-words';

export type LogVideoWords = {
  /**
   * Said with the row: how many, how many of those are private, who can watch the climber's own when not everyone
   * can, and how a single one of theirs is doing.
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
      const label = [count(), audienceWord(videos.audience, t), progress].filter(Boolean).join(', ');
      const action = total === 1 && whatOpens(videos) !== 'attempts' ? t('log.play') : t('log.show');
      return { label, action, button: [action, label].join(', ') };
    },
    [t, words],
  );
}
