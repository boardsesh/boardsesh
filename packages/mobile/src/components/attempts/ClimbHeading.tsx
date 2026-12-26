import { toBoardName } from '@boardsesh/board-config';
import type { Climb } from '@boardsesh/shared-schema';
import { memo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useDisplayGrade } from '../../hooks/use-display-grade';
import type { AttemptProject } from '../../lib/attempts/types';
import { borderRadius, spacing } from '../../theme/tokens';
import { ClimbListThumbnail } from '../ClimbListThumbnail';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
import { useProjectClimb } from './use-project-climb';

export type ClimbHeadingProps = {
  project: AttemptProject;
  detail: string;
  /** A second line for what does not fit the first, such as when it was logged. */
  note?: string;
  /** A search already brought it. Without it the climb is looked up. */
  climb?: Climb;
};
type ViewProps = Pick<ClimbHeadingProps, 'detail' | 'note'> & {
  name: string;
  grade?: { label: string; color: string } | null;
  picture: ReactNode;
};

const picture = { width: 44, height: 56 };

/** A climb named the way the climb lists do: its board, its name and the whole grade. */
export function ClimbHeadingView({ name, grade, detail, note, picture: art }: ViewProps) {
  return (
    <View style={styles.row}>
      <View style={styles.picture} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {art}
      </View>
      <View style={styles.words}>
        <View style={styles.title}>
          <Text variant="headline" emphasized color={colors.label} numberOfLines={2} style={styles.name}>
            {name}
          </Text>
          {grade ? (
            <Text variant="headline" emphasized color={grade.color} numberOfLines={1} style={styles.grade}>
              {grade.label}
            </Text>
          ) : null}
        </View>
        <Text variant="footnote" color={colors.secondaryLabel}>
          {detail}
        </Text>
        {note ? (
          <Text variant="footnote" color={colors.secondaryLabel}>
            {note}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

export const ClimbHeading = memo(function ClimbHeading({ project, detail, note, climb: known }: ClimbHeadingProps) {
  const { t: session } = useTranslation('session');
  const { climb, config } = useProjectClimb(project, known);
  const { resolveGrade } = useDisplayGrade();
  const boardName = toBoardName(project.boardName);
  const grade = climb && boardName ? resolveGrade(climb, boardName) : null;
  return (
    <ClimbHeadingView
      name={project.climbName || climb?.name || session('detail.unknownClimb')}
      grade={grade?.label ? grade : null}
      detail={detail}
      note={note}
      picture={
        climb && config ? (
          <ClimbListThumbnail
            climbUuid={climb.uuid}
            frames={climb.frames}
            boardName={config.boardName}
            layoutId={config.layoutId}
            sizeId={config.sizeId}
            setIds={config.setIds.join(',')}
            mirrored={project.isMirror}
            size={picture}
          />
        ) : null
      }
    />
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], flex: 1 },
  picture: { ...picture, borderRadius: borderRadius.md, overflow: 'hidden', backgroundColor: colors.chromeFill },
  words: { flex: 1, gap: spacing[1] / 2 },
  title: { flexDirection: 'row', alignItems: 'baseline', gap: spacing[2] },
  name: { flexShrink: 1 },
  // A grade is never cut: the name gives way.
  grade: { flexShrink: 0 },
});
