import { toBoardName } from '@boardsesh/board-config';
import type { Climb } from '@boardsesh/shared-schema';
import { memo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useDisplayGrade } from '../../hooks/use-display-grade';
import type { AttemptProject } from '../../lib/attempts/types';
import type { BoardConfig } from '../../providers/drawer-host-provider';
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
  /** At large text sizes the name takes the whole width and the grade can go under it. */
  isLarge?: boolean;
};
type ViewProps = Pick<ClimbHeadingProps, 'detail' | 'note' | 'isLarge'> & {
  name: string;
  grade?: { label: string; color: string } | null;
  /** It is still being read, so its place is kept and a long name doesn't wrap later. */
  isGradePending?: boolean;
  picture: ReactNode;
  /** After the name: that it is a benchmark, or that somebody has a video on it. */
  marks?: ReactNode;
};

const picture = { width: 44, height: 56 };

/** A climb named the way the climb lists do: its board, its name and the whole grade. */
export function ClimbHeadingView({
  name,
  grade,
  isGradePending,
  detail,
  note,
  isLarge,
  picture: art,
  marks,
}: ViewProps) {
  return (
    <View style={styles.row}>
      <View style={styles.picture} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {art}
      </View>
      <View style={styles.words}>
        <View style={[styles.title, isLarge && styles.wraps]}>
          <Text variant="headline" emphasized color={colors.label} numberOfLines={2} style={styles.name}>
            {name}
          </Text>
          {marks}
          {grade ? (
            <Text variant="headline" emphasized color={grade.color} numberOfLines={1} style={styles.grade}>
              {grade.label}
            </Text>
          ) : null}
          {isGradePending ? <View style={styles.gradeToCome} /> : null}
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

type ClimbPictureProps = {
  climb: Climb;
  board: Omit<BoardConfig, 'angle'>;
  isMirror: boolean;
  loadSprayWall?: boolean;
};

/** The climb on its board, at the size of a heading. */
export function ClimbPicture({ climb, board, isMirror, loadSprayWall }: ClimbPictureProps) {
  const boardName = toBoardName(board.boardName);
  return boardName ? (
    <ClimbListThumbnail
      climbUuid={climb.uuid}
      frames={climb.frames}
      boardName={boardName}
      layoutId={board.layoutId}
      sizeId={board.sizeId}
      setIds={board.setIds}
      mirrored={isMirror}
      loadSprayWall={loadSprayWall}
      size={picture}
    />
  ) : null;
}

export const ClimbHeading = memo(function ClimbHeading({ project, detail, note, isLarge }: ClimbHeadingProps) {
  const { t: session } = useTranslation('session');
  const { climb, config, isLoading } = useProjectClimb(project);
  const { resolveGrade } = useDisplayGrade();
  const boardName = toBoardName(project.boardName);
  const grade = climb && boardName ? resolveGrade(climb, boardName) : null;
  return (
    <ClimbHeadingView
      name={project.climbName || climb?.name || session('detail.unknownClimb')}
      grade={grade?.label ? grade : null}
      isGradePending={isLoading}
      detail={detail}
      note={note}
      isLarge={isLarge}
      picture={
        climb && config ? (
          <ClimbPicture
            climb={climb}
            board={{ ...config, setIds: config.setIds.join(',') }}
            isMirror={project.isMirror}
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
  wraps: { flexWrap: 'wrap', rowGap: 0 },
  name: { flexShrink: 1 },
  // A grade is never cut: the name gives way.
  grade: { flexShrink: 0 },
  gradeToCome: { width: 36, flexShrink: 0 },
});
