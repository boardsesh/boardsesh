import { toBoardName } from '@boardsesh/board-config';
import { memo, useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useDisplayGrade } from '../../hooks/use-display-grade';
import type { AttemptProject } from '../../lib/attempts/types';
import { borderRadius } from '../../theme/tokens';
import { ArtRow } from '../ArtRow';
import { ClimbPicture } from '../attempts/ClimbHeading';
import { useReviewText } from '../attempts/review-text';
import { useProjectClimb } from '../attempts/use-project-climb';
import { storyColors as colors } from '../story-player/story-palette';
import { Text } from '../Text';

export type ClimbAnswerProps = {
  id: string;
  project: AttemptProject;
  /** Why it is offered. */
  reason: string;
  onAnswer: (id: string) => void;
};
type ViewProps = Pick<ClimbAnswerProps, 'id' | 'onAnswer'> & {
  name: string;
  line: string;
  grade: { label: string; color: string } | null;
  picture: ReactNode;
};

export const ClimbAnswerRowView = memo(function ClimbAnswerRowView({
  id,
  name,
  line,
  grade,
  picture,
  onAnswer,
}: ViewProps) {
  const art = useMemo(() => <View style={styles.picture}>{picture}</View>, [picture]);
  const status = useMemo(
    () =>
      grade ? (
        <Text variant="headline" emphasized color={grade.color} numberOfLines={1} style={styles.grade}>
          {grade.label}
        </Text>
      ) : null,
    [grade],
  );
  const subtitle = useMemo(
    () => (
      <Text variant="subheadline" tone="secondary" numberOfLines={1}>
        {line}
      </Text>
    ),
    [line],
  );
  return (
    <ArtRow
      art={art}
      artSize="regular"
      title={name}
      status={status}
      keepsStatusOnLine
      titleLines={2}
      subtitle={subtitle}
      accessibilityLabel={[name, grade?.label, line].filter(Boolean).join(', ')}
      onPress={() => onAnswer(id)}
      testID={`climb-answer-${id}`}
    />
  );
});

/** One climb to choose, named the way the climb lists do: its board, its name and the whole grade. */
export const ClimbAnswerRow = memo(function ClimbAnswerRow({ id, project, reason, onAnswer }: ClimbAnswerProps) {
  const { t: session } = useTranslation('session');
  const { angleOf, join } = useReviewText();
  const { climb, config } = useProjectClimb(project);
  const { resolveGrade } = useDisplayGrade();
  const boardName = toBoardName(project.boardName);
  const { label, color } = (climb && boardName && resolveGrade(climb, boardName)) || {};
  const grade = useMemo(() => (label && color ? { label, color } : null), [label, color]);
  const { isMirror } = project;
  const setIds = config?.setIds.join(',');
  const { boardName: board, layoutId, sizeId } = config ?? {};
  const picture = useMemo(
    () =>
      climb && config ? (
        <ClimbPicture climb={climb} board={{ ...config, setIds: config.setIds.join(',') }} isMirror={isMirror} />
      ) : null,
    // `config` is a new object with each render.
    [climb, board, layoutId, sizeId, setIds, isMirror],
  );
  return (
    <ClimbAnswerRowView
      id={id}
      name={project.climbName || climb?.name || session('detail.unknownClimb')}
      // The reason first: the line is cut at its end.
      line={join(reason, angleOf(project))}
      grade={grade}
      picture={picture}
      onAnswer={onAnswer}
    />
  );
});

const styles = StyleSheet.create({
  picture: {
    width: 44,
    height: 56,
    borderRadius: borderRadius.md,
    overflow: 'hidden',
    backgroundColor: colors.chromeFill,
  },
  // A grade is never cut: the name gives way.
  grade: { flexShrink: 0 },
});
