import { logbookClimbAngleKey, useOptionalBoardLogbook } from '@boardsesh/board-react';
import { useClimbOpinion } from './use-climb-opinion';
import { useMyGrade } from './use-my-grade';
import { usePersonalGradesActive } from './use-personal-grades';

/** A Kilter rating may be the only record at an angle. A direct link and
 * a shared queue carry no private grade. Keep the lookup off list rows. */
export function useDrawerMyGrade(boardType: string, climbUuid: string, angle: number, rowDifficulty?: number | null) {
  const personal = usePersonalGradesActive();
  const logbook = useOptionalBoardLogbook();
  const entries = logbook?.logbookByClimbAngle.get(logbookClimbAngleKey(climbUuid, angle));
  const standalone = useClimbOpinion(
    { boardType, climbUuid, angle },
    personal && boardType === 'kilter' && !!climbUuid && !entries?.length,
  );
  return useMyGrade(climbUuid, angle, { rowDifficulty, localFallback: !!climbUuid, standalone });
}
