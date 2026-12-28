import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useCutGoesOnAway } from '../../lib/video-post/cut-goes-on';
import type { PostingNow } from '../../lib/video-post/posting-now';

export type PostingWords = {
  title: string;
  /** One short line under it, in every state: a line that comes and goes moves the whole list. */
  detail: string;
  /** The line is about what went wrong. */
  isDetailWrong: boolean;
  /** Everything there is to say, but no percents. */
  spoken: string;
};

/** All that a climber is posting, in a few words. */
export function usePostingWords(): (posting: PostingNow) => PostingWords {
  const { t } = useTranslation('video');
  // The system keeps the app running with what a cut needs, so leaving it stops nothing.
  const goesOn = useCutGoesOnAway();
  return useCallback(
    ({ line, number, total, onTheirWay, failed, preparing, percent }) => {
      const wrong = failed > 0 ? t('postingNow.failed', { count: failed }) : null;
      const waiting = t('postingNow.waiting', { count: onTheirWay });
      /** What needs a look comes before how many wait. The sheet has both. */
      const say = (title: string, about = waiting, detail = wrong ?? about): PostingWords => ({
        title,
        detail,
        isDetailWrong: detail === wrong,
        spoken: [title, about, wrong].filter(Boolean).join(', '),
      });
      switch (line) {
        case 'getting': {
          const title = total > 1 ? t('postingNow.getting', { number, total }) : t('postingNow.gettingOne');
          return goesOn
            ? say(title)
            : say(
                title,
                t('postingNow.keepOpen', { count: preparing }),
                // That one of them failed can wait. This can't, and the row has the warning sign either way.
                t('postingNow.keepOpenShort'),
              );
        }
        case 'posting': {
          const title = total > 1 ? t('postingNow.position', { number, total }) : t('postingNow.one');
          return say(title, '', wrong ?? t('postingNow.percent', { percent: percent ?? 0 }));
        }
        case 'asks':
          return say(t('sent.askTitle'));
        case 'wifi':
          return say(t('postingNow.wifi'));
        case 'signal':
          return say(t('postingNow.signal'));
        case 'failed':
          return { title: wrong ?? '', detail: t('postingNow.seeWhy'), isDetailWrong: false, spoken: wrong ?? '' };
      }
    },
    [t, goesOn],
  );
}
