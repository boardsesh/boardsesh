import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useGradeFormat } from '../../hooks/use-grade-format';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { climbLine } from '../video-compare/climb-line';
import { clockSeconds } from '../video-compare/format-clock';
import { useSpokenTime } from '../video-post/use-spoken-time';
import { useVideoWords } from './use-video-words';

/** What a screen reader says for a still of a session's video: whose it is, the climb, its grade and how long. */
export function usePlayLabel(): (video: ShownVideo) => string {
  const { t } = useTranslation('feed');
  const { t: tVideo } = useTranslation('video');
  const { formatGrade } = useGradeFormat();
  const spokenTime = useSpokenTime();
  const wordsOf = useVideoWords();
  return useCallback(
    (video) => {
      const { climb, climber, isMine, seconds } = video;
      const name = climb.name ?? tVideo('card.climb');
      const climberName = climber?.displayName?.trim();
      const say = () => {
        if (isMine) {
          return t('sessionFeedCard.playYourVideo', { climb: name });
        }
        return climberName
          ? t('sessionFeedCard.playVideoBy', { climber: climberName, climb: name })
          : t('sessionFeedCard.playVideo', { climb: name });
      };
      return [
        say(),
        climbLine(climb, formatGrade, tVideo),
        wordsOf(video)?.spoken,
        seconds === null ? null : spokenTime(clockSeconds(seconds) * 1000),
      ]
        .filter(Boolean)
        .join(', ');
    },
    [t, tVideo, formatGrade, spokenTime, wordsOf],
  );
}
