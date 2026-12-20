import { memo } from 'react';
import { LiveGradeChip } from '../live-sessions/LiveBadges';

export type ProfileGradePillProps = { grade: string };

/** The grade's colour as the fill, black or white ink by contrast. Never shrinks, so a grade is never cut. */
export const ProfileGradePill = memo(function ProfileGradePill({ grade }: ProfileGradePillProps) {
  return <LiveGradeChip rawGrade={grade} label={grade} />;
});
