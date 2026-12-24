import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useGradeFormat } from '../../hooks/use-grade-format';
import type { ClimbHighlight } from '../../lib/climb-share-target';
import { climbLine } from '../video-compare/climb-line';
import type { VideoPostTarget } from '../video-post/video-post-target';

/** What the stickers say about the climb. */
export type StickerClimb = {
  name: string;
  /** Grade and angle, "V3 · 40°". Null when the climb has neither. */
  line: string | null;
  /** What the board sticker draws. Null where there is none: that art is someone's own wall. */
  board: { highlight: ClimbHighlight; frames: string } | null;
};

export function useStickerClimb({ climb, difficulty, sticker, frames }: VideoPostTarget): StickerClimb {
  const { t } = useTranslation('video');
  const { formatGrade } = useGradeFormat();
  const line = climbLine({ ...climb, difficulty }, formatGrade, t);
  const { name } = climb;
  return useMemo(
    () => ({ name, line, board: sticker && frames ? { highlight: sticker, frames } : null }),
    [name, line, sticker, frames],
  );
}
