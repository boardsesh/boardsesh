import { toBoardName } from '@boardsesh/board-config';
import { useTranslation } from 'react-i18next';
import { useDisplayGrade } from '../../hooks/use-display-grade';
import type { AttemptProject } from '../../lib/attempts/types';
import { useProjectClimb } from '../attempts/use-project-climb';
import type { VideoClimb } from './your-video';

const NOWHERE: AttemptProject = {
  boardName: '',
  climbUuid: '',
  climbName: '',
  layoutId: null,
  angle: 0,
  isMirror: false,
  sessionId: null,
  tickUuid: null,
};

/** The climb of a private video with its grade, the way the climb lists show it. Null when nobody knows it. */
export function useClimbWords(project: AttemptProject | null): VideoClimb | null {
  const { t: session } = useTranslation('session');
  const { climb } = useProjectClimb(project ?? NOWHERE, project !== null);
  const { resolveGrade } = useDisplayGrade();
  if (!project) {
    return null;
  }
  const boardName = toBoardName(project.boardName);
  return {
    name: project.climbName || climb?.name || session('detail.unknownClimb'),
    boardName: project.boardName,
    difficulty: climb?.difficulty ?? null,
    angle: project.angle,
    grade: (climb && boardName && resolveGrade(climb, boardName).label) || null,
  };
}
