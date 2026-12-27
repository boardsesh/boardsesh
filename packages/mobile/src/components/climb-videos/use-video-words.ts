import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { formatBytes } from '../../lib/format-bytes';

/** What can be done about it right there, without opening the video. */
export type VideoLineAction = 'try-again' | 'post-now' | 'see-why' | 'remove';

export type VideoWords = {
  /** For the line above the cards on a climb. It counts up while a video goes up. */
  line: string;
  /** For under a card, where the name of the climb is already said. */
  short: string;
  /** Read out when it changes, and part of the card's own label. Never with a percentage in it. */
  spoken: string;
  action: VideoLineAction | null;
};

/** Where one of the climber's own videos is, in one place, so the climb, the profile and the grid agree. */
export function useVideoWords(): (video: Pick<ShownVideo, 'stage' | 'post'>) => VideoWords | null {
  const { t, i18n } = useTranslation('video');
  const { language } = i18n;
  return useCallback(
    ({ stage, post }) => {
      const say = (line: string, short: string, rest: Partial<VideoWords> = {}): VideoWords => ({
        line,
        short,
        spoken: line,
        action: null,
        ...rest,
      });
      switch (stage.kind) {
        case 'live':
          return null;
        case 'uploading': {
          const percent = post?.percent ?? 0;
          return say(t('card.posting', { percent }), t('card.short.posting', { percent }), {
            spoken: t('card.postingSpoken'),
          });
        }
        case 'preparing':
          return say(t('card.preparing'), t('card.short.onItsWay'));
        case 'queued':
          return say(t('card.queued'), t('card.short.onItsWay'));
        case 'elsewhere':
          return say(t('card.elsewhere'), t('card.short.onItsWay'));
        case 'paused':
          return say(t('sent.paused'), t('card.short.paused'));
        case 'waiting-for-signal':
          return say(t('card.noSignal'), t('card.short.waiting'), { spoken: t('sent.noSignal') });
        case 'waiting-for-wifi':
          return say(t('card.wifi'), t('card.short.waiting'), { spoken: t('sent.wifi'), action: 'post-now' });
        case 'mobile-data-question':
          return say(
            t('card.askMobileData', { size: formatBytes(post?.bytes ?? 0, language) }),
            t('card.short.waiting'),
            { action: 'post-now' },
          );
        case 'almost-live':
          return say(t('card.almostLive'), t('card.short.almostLive'));
        case 'failed':
          if (stage.reason === 'removed') {
            // Nothing went wrong, so there is no why. What is left is the copy on this phone.
            return say(t('card.deleted'), t('card.short.deleted'), { action: post ? 'remove' : null });
          }
          return say(t('card.failed'), t('sent.failed'), {
            // The rules come up on the page of the video, not over a list.
            action: stage.canTryAgain && stage.reason !== 'rules' ? 'try-again' : 'see-why',
          });
        case 'taken-down':
          return stage.because === 'CHECKING'
            ? say(t('card.hidden'), t('card.short.hidden'), { action: 'see-why' })
            : say(t('card.takenDown'), t('card.short.takenDown'), { action: 'see-why' });
      }
    },
    [t, language],
  );
}
