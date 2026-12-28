import { useTranslation } from 'react-i18next';
import { LONGEST_MS, type VideoTrim } from '@boardsesh/video-edit';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { useSpokenTime } from './use-spoken-time';

/** A private selection can be longer than a post. Moving either handle can slide both ends. */
export function useSavedTrimNote(saved: VideoTrim | undefined, posting: VideoTrim) {
  const { t } = useTranslation('video');
  const spoken = useSpokenTime();
  if (!saved) {
    return null;
  }
  const start = posting.startMs - saved.startMs;
  const end = saved.endMs - posting.endMs;
  if (start < 0 || end < 0) {
    return t('post.outsideTrim');
  }
  if (saved.endMs - saved.startMs <= LONGEST_MS) {
    return null;
  }
  // Match the tenth-second precision of the handles. Never say “0 seconds” was skipped.
  if (start >= 50 && end >= 50) {
    return t('post.skipsBoth', { start: spoken(start), end: spoken(end) });
  }
  if (start >= 50) {
    return t('post.skipsStart', { time: spoken(start) });
  }
  return end >= 50 ? t('post.skipsEnd', { time: spoken(end) }) : null;
}

export function SavedTrimNote({ saved, posting }: { saved: VideoTrim; posting: VideoTrim }) {
  const words = useSavedTrimNote(saved, posting);
  return words ? (
    <Text variant="footnote" color={storyColors.label}>
      {words}
    </Text>
  ) : null;
}
