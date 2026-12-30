import { memo } from 'react';
import { LiveGradeChip } from '../live-sessions/LiveBadges';

export type ProfileGradePillProps = {
  grade: string;
  /** The fill, when the climber's own grade choice gives another one than the label's. */
  color?: string;
  /** On a line of text that grows without a cap, as on a feed card: the grade grows along. */
  isOnTextLine?: boolean;
};

/** At the largest text a V-grade still fits beside a feed card's art. */
const TEXT_LINE_MAX_FONT_SCALE = 2.5;

/** The grade's colour as the fill, black or white ink by contrast. Never shrinks, so a grade is never cut. */
export const ProfileGradePill = memo(function ProfileGradePill({
  grade,
  color,
  isOnTextLine = false,
}: ProfileGradePillProps) {
  return (
    <LiveGradeChip
      rawGrade={grade}
      label={grade}
      color={color}
      maxFontSizeMultiplier={isOnTextLine ? TEXT_LINE_MAX_FONT_SCALE : undefined}
    />
  );
});
