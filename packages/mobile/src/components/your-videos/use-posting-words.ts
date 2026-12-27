import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { PostingNow } from '../../lib/video-post/posting-now';

export type PostingWords = {
  title: string;
  /** Under it: how many wait, and how many need a look. */
  detail: string | null;
  /** Without the percents. */
  spoken: string;
};

/** All that a climber is posting, in a few words. */
export function usePostingWords(): (posting: PostingNow) => PostingWords {
  const { t } = useTranslation('video');
  return useCallback(
    ({ line, number, total, onTheirWay, failed, preparing }) => {
      const wrong = failed > 0 ? t('postingNow.failed', { count: failed }) : null;
      const say = (title: string, about: string | null): PostingWords => {
        const detail = [about, wrong].filter(Boolean).join(' · ') || null;
        return { title, detail, spoken: [title, about, wrong].filter(Boolean).join(', ') };
      };
      switch (line) {
        case 'getting':
          return say(
            total > 1 ? t('postingNow.getting', { number, total }) : t('postingNow.gettingOne'),
            t('postingNow.keepOpen', { count: preparing }),
          );
        case 'posting':
          return say(total > 1 ? t('postingNow.position', { number, total }) : t('postingNow.one'), null);
        case 'asks':
          return say(t('sent.askTitle'), t('postingNow.waiting', { count: onTheirWay }));
        case 'wifi':
          return say(t('postingNow.wifi'), t('postingNow.waiting', { count: onTheirWay }));
        case 'signal':
          return say(t('postingNow.signal'), t('postingNow.waiting', { count: onTheirWay }));
        case 'failed':
          return { title: wrong ?? '', detail: null, spoken: wrong ?? '' };
      }
    },
    [t],
  );
}
