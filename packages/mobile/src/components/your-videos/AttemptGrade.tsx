import { toBoardName } from '@boardsesh/board-config';
import { memo } from 'react';
import { StyleSheet } from 'react-native';
import { useDisplayGrade } from '../../hooks/use-display-grade';
import type { AttemptProject } from '../../lib/attempts/types';
import { useProjectClimb } from '../attempts/use-project-climb';
import { Text } from '../Text';

/** The grade of the climb of a saved video. The phone's own catalogue answers it, so it is there offline. */
export function useAttemptGrade(project: AttemptProject): { label: string; color: string } | null {
  const { climb } = useProjectClimb(project);
  const { resolveGrade } = useDisplayGrade();
  const boardName = toBoardName(project.boardName);
  const grade = climb && boardName ? resolveGrade(climb, boardName) : null;
  return grade?.label ? { label: grade.label, color: grade.color } : null;
}

export const AttemptGrade = memo(function AttemptGrade({ project }: { project: AttemptProject }) {
  const grade = useAttemptGrade(project);
  return grade ? (
    <Text variant="headline" emphasized color={grade.color} style={styles.grade}>
      {grade.label}
    </Text>
  ) : null;
});

// A grade is never cut: the name gives way.
const styles = StyleSheet.create({ grade: { flexShrink: 0 } });
