import { useEffectiveClimbStats } from '@boardsesh/board-react';
import { SPRAY_SET, spraySizeIdForLayout } from '@boardsesh/board-config';
import { useClimb } from '../../lib/graphql/hooks';

type TickStatsInput = {
  boardName: string;
  layoutId?: number;
  climbUuid: string;
  angle: number;
  statsAngle?: number | null;
  ascensionistCount?: number | null;
  difficulty?: string | null;
  visible?: boolean;
};

/** Use the same exact-angle stats as the drawer. Until that read resolves,
 * never use a grade or sender count carried over from a different angle.
 */
export function useSprayTickStats({
  boardName,
  layoutId,
  climbUuid,
  angle,
  statsAngle,
  ascensionistCount,
  difficulty,
  visible = true,
}: TickStatsInput) {
  const spray = boardName === 'spray';
  const matches = statsAngle == null || angle === statsAngle;
  const opening = {
    ascensionistCount: matches ? (ascensionistCount ?? 0) : 0,
    difficulty: matches ? difficulty : null,
  };
  // The detail reader uses SQLite for downloaded walls, including on a cold
  // offline launch. Keep live stats authoritative, even when a grade was removed.
  const enabled = spray && visible && !!layoutId && !!climbUuid;
  const needsDetail = enabled && !opening.ascensionistCount && !opening.difficulty?.trim();
  const { data: detail } = useClimb(
    needsDetail
      ? {
          boardName: 'spray',
          layoutId,
          sizeId: spraySizeIdForLayout(layoutId),
          setIds: String(SPRAY_SET.id),
          climbUuid,
          angle,
        }
      : null,
  );
  const exactDetail =
    needsDetail &&
    detail?.uuid === climbUuid &&
    detail.angle === angle &&
    (detail.statsAngle == null || detail.statsAngle === angle);
  const base = exactDetail ? { ascensionistCount: detail.ascensionist_count, difficulty: detail.difficulty } : opening;
  const live = useEffectiveClimbStats('spray', layoutId ?? 0, climbUuid, angle, base, { enabled });
  const stats = spray ? live : base;
  return {
    difficulty: stats.difficulty,
    requiresGrade: spray && stats.ascensionistCount === 0 && !stats.difficulty?.trim(),
  };
}
