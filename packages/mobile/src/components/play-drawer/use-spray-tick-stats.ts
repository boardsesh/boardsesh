import { useEffectiveClimbStats } from '@boardsesh/board-react';
import { isFirstAscentTick } from './use-tick-saver';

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
  const base = {
    ascensionistCount: matches ? (ascensionistCount ?? 0) : 0,
    difficulty: matches ? difficulty : null,
  };
  const live = useEffectiveClimbStats('spray', layoutId ?? 0, climbUuid, angle, base, {
    enabled: spray && visible && !!layoutId && !!climbUuid,
  });
  const stats = spray ? live : base;
  return {
    difficulty: stats.difficulty,
    requiresGrade: isFirstAscentTick(boardName, stats.ascensionistCount) && !stats.difficulty?.trim(),
  };
}
