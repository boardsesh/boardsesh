import { DEFAULT_GRADE_COLOR, getGradeColor } from '@boardsesh/board-constants/grade-colors';
import { StyleSheet } from 'react-native';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { Text, type TextVariant } from '../Text';
import type { VideoClimb } from './your-video';

type ClimbGradeProps = { climb: Pick<VideoClimb, 'difficulty' | 'boardName'>; variant?: TextVariant };

/** The grade beside a climb's name, in its own colour. It never shrinks, so a long name can't cut it. */
export function ClimbGrade({ climb, variant = 'headline' }: ClimbGradeProps) {
  const { formatGrade } = useGradeFormat();
  const grade = formatGrade(climb.difficulty, climb.boardName);
  return grade ? (
    <Text
      variant={variant}
      emphasized
      color={getGradeColor(climb.difficulty) ?? DEFAULT_GRADE_COLOR}
      style={styles.grade}
    >
      {grade}
    </Text>
  ) : null;
}

const styles = StyleSheet.create({ grade: { flexShrink: 0 } });
