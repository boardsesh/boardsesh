'use client';

import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { WatchableVideo } from '@/app/lib/climb-videos/climb-video-requests';

/** The day a video went up, in the page's language. An unreadable date says nothing rather than "Invalid Date". */
export function formatPostedOn(postedAt: string, locale: string): string {
  const posted = new Date(postedAt);
  if (Number.isNaN(posted.getTime())) {
    return '';
  }
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(posted);
}

/** The words every surface says about one video: who posted it, and the names its player and play button carry. */
export function useVideoWords(video: Pick<WatchableVideo, 'climber' | 'postedAt'>) {
  const { t, i18n } = useTranslation('climbs');
  const name = video.climber.displayName?.trim() || null;
  return useMemo(
    () => ({
      climber: name ?? t('videos.someClimber'),
      playLabel: name ? t('videos.playBy', { name }) : t('videos.play'),
      videoLabel: name ? t('videos.by', { name }) : t('videos.bySomeClimber'),
      postedOn: formatPostedOn(video.postedAt, i18n.language),
    }),
    [name, t, video.postedAt, i18n.language],
  );
}
