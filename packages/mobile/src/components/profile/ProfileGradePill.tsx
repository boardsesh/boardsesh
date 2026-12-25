import { memo } from 'react';
import { LiveGradeChip } from '../live-sessions/LiveBadges';

export type ProfileGradePillProps = {
  grade: string;
  /** The fill, when the climber's own grade choice gives another one than the label's. */
  color?: string;
};

/** The grade's colour as the fill, black or white ink by contrast. Never shrinks, so a grade is never cut. */
export const ProfileGradePill = memo(function ProfileGradePill({ grade, color }: ProfileGradePillProps) {
  return <LiveGradeChip rawGrade={grade} label={grade} color={color} />;
});
