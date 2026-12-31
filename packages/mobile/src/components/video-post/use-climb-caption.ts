import { useTranslation } from 'react-i18next';
import { useDisplayGrade } from '../../hooks/use-display-grade';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { useClimbName } from '../attempts/use-climb-name';
import { useProjectClimb } from '../attempts/use-project-climb';
import type { VideoPostTarget } from './video-post-target';

const NBSP = '\u00a0';

/**
 * The climb of a video in words. A send from the library doesn't know its grade, so the phone's catalogue is asked.
 * Until that answers, and for a climb without one, the grade is left out.
 */
export function useClimbCaption({
  climb,
  difficulty,
  layoutId,
}: Pick<VideoPostTarget, 'climb' | 'difficulty' | 'layoutId'>) {
  const { t } = useTranslation('video');
  const nameOf = useClimbName();
  const { formatGrade } = useGradeFormat();
  const { resolveGrade } = useDisplayGrade();
  const { boardName, uuid, angle } = climb;
  const looked = useProjectClimb(
    { boardName, layoutId: layoutId ?? null, angle, climbUuid: uuid },
    difficulty === null && layoutId !== undefined,
  ).climb;
  const known = looked ? resolveGrade(looked, boardName).label : null;
  const grade = difficulty === null ? known : formatGrade(difficulty, boardName);
  const name = nameOf(climb.name);
  const titled = [name, grade?.replaceAll(' ', NBSP)].filter(Boolean).join(' ');
  return {
    name,
    /** "Left Snowboard track V6" */
    titled,
    /** "Left Snowboard track V6 · 35°". It only breaks between words of the name, never inside the grade or before the angle. */
    line: `${titled}${NBSP}·${NBSP}${t('compare.angle', { angle })}`,
  };
}
