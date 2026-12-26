import { memo, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import type { ReviewGroup } from '../../lib/attempts/review-groups';
import { borderRadius, spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
import { ClimbHeading, type ClimbHeadingProps } from './ClimbHeading';
import { useReviewText } from './review-text';

type Props = {
  group: ReviewGroup;
  disabled: boolean;
  onChange: (ids: readonly string[]) => void;
  /** Stories draw a climb without asking for it. */
  Heading?: ComponentType<ClimbHeadingProps>;
};

/** The climb a pile of videos belongs to. A tap changes it for all of them. */
export const ReviewGroupHeader = memo(function ReviewGroupHeader({
  group,
  disabled,
  onChange,
  Heading = ClimbHeading,
}: Props) {
  const { t } = useTranslation('video');
  const { t: session } = useTranslation('session');
  const { join, angleOf, evidence, span } = useReviewText();
  const { project, clips } = group;
  const videos = t('bulk.videos', { count: clips.length });
  const when = project ? evidence(group) : span(clips.map(({ clip }) => clip));
  const detail = project ? join(angleOf(project), when) : join(videos, when);
  const title = project ? project.climbName || session('detail.unknownClimb') : t('share.title');
  return (
    <PressableSurface
      style={styles.header}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={[title, detail, project && videos].filter(Boolean).join(', ')}
      accessibilityHint={project ? t('bulk.changeClimb') : t('bulk.choose')}
      disabled={disabled}
      onPress={() => onChange(clips.map(({ clip }) => clip.id))}
      testID="review-group"
    >
      {project ? (
        <Heading project={project} detail={detail} />
      ) : (
        <>
          <View style={styles.unknown}>
            <Icon name="help" size={24} color={colors.accent} />
          </View>
          <View style={styles.words}>
            <Text variant="headline" emphasized color={colors.label}>
              {title}
            </Text>
            <Text variant="footnote" color={colors.secondaryLabel}>
              {detail}
            </Text>
          </View>
        </>
      )}
      {project ? (
        <Text variant="subheadline" color={colors.secondaryLabel}>
          {t('bulk.change')}
        </Text>
      ) : (
        <Icon name="chevron.right" size={16} weight="semibold" color={colors.secondaryLabel} />
      )}
    </PressableSurface>
  );
});

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    minHeight: 80,
    marginTop: spacing[3],
    paddingHorizontal: spacing[3],
    paddingTop: spacing[3],
    paddingBottom: spacing[2],
    backgroundColor: colors.card,
    borderTopLeftRadius: borderRadius.xl,
    borderTopRightRadius: borderRadius.xl,
    borderCurve: 'continuous',
  },
  unknown: {
    width: 44,
    height: 56,
    borderRadius: borderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.wash,
  },
  words: { flex: 1, gap: spacing[1] / 2 },
});
