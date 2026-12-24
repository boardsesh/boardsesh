import { useEffect, useRef } from 'react';
import { useIsFocused } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { announceQueued } from '../../lib/announce-queued';
import type { BetaVideos } from './use-beta-videos';
import { useVideoWords } from './use-video-words';

/**
 * Reads out where the climber's own video on a climb is when that changes, and only on the screen in
 * front. For whatever holds the videos and stays there while they are folded away: the line above the
 * cards goes with them.
 */
export function useVideoNews(climbUuid: string, { items, inTheLine }: Pick<BetaVideos, 'items' | 'inTheLine'>) {
  const { t } = useTranslation('video');
  const isFocused = useIsFocused();
  const wordsFor = useVideoWords();
  const id = inTheLine?.id;
  const spoken = (inTheLine && wordsFor(inTheLine)?.spoken) ?? null;
  const last = useRef({ climbUuid, id, spoken });
  useEffect(() => {
    const before = last.current;
    last.current = { climbUuid, id, spoken };
    // One that wasn't there before is read with the screen. The first look at another climb is no news either.
    const isNews = before.climbUuid === climbUuid && before.id !== undefined && before.spoken !== spoken;
    if (!isFocused || !isNews) {
      return;
    }
    const wentLive = items.some(
      (item) => item.kind === 'video' && item.video.id === before.id && item.video.stage.kind === 'live',
    );
    const news = spoken ?? (wentLive ? t('sent.live') : null);
    if (news) {
      announceQueued(news);
    }
  }, [climbUuid, items, id, spoken, isFocused, t]);
}
