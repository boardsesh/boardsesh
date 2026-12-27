import { memo, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import type { ReviewGroup } from '../../lib/attempts/review-groups';
import { borderRadius, spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { NavigationChevron } from '../NavigationChevron';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
import { ClimbHeading, type ClimbHeadingProps } from './ClimbHeading';
import { isLargeText } from './review-metrics';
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
  const { join, angleOf, evidence, span } = useReviewText();
  const { project, clips, evidence: evidenceKind } = group;
  const isLarge = isLargeText(useWindowDimensions().fontScale);
  const videos = t('bulk.videos', { count: clips.length });
  const when = project ? evidence(group) : span(clips.map(({ clip }) => clip));
  const detail = project ? join(angleOf(project), when) : join(videos, when);
  return (
    <PressableSurface
      style={[styles.header, isLarge && !!project && styles.stacked]}
      feedback="opacity"
      accessibilityRole="button"
      // No label of its own: the heading inside has the name and the grade.
      accessibilityValue={project ? { text: videos } : undefined}
      accessibilityHint={project ? t('bulk.changeClimb') : t('bulk.choose')}
      disabled={disabled}
      onPress={() => onChange(clips.map(({ clip }) => clip.id))}
      testID="review-group"
    >
      {project ? (
        <View style={[styles.heading, isLarge ? styles.whole : styles.beside]}>
          <Heading project={project} detail={detail} isLarge={isLarge} />
        </View>
      ) : (
        <>
          <View style={styles.unknown}>
            <Icon name="help" size={24} color={colors.accent} />
          </View>
          <View style={styles.words}>
            <Text variant="headline" emphasized color={colors.label}>
              {t('share.title')}
            </Text>
            <Text variant="footnote" color={colors.secondaryLabel}>
              {detail}
            </Text>
          </View>
        </>
      )}
      {project ? (
        <Text variant="subheadline" color={colors.secondaryLabel}>
          {evidenceKind === 'lit' ? t('bulk.confirm') : t('bulk.change')}
        </Text>
      ) : (
        <NavigationChevron weight="semibold" color={colors.secondaryLabel} />
      )}
    </PressableSurface>
  );
});

/** Shared with the header that waits, which is as high as this one. */
export { styles as reviewHeaderStyles };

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
  stacked: { flexDirection: 'column', alignItems: 'flex-end', gap: spacing[1] },
  heading: { flexDirection: 'row' },
  beside: { flex: 1 },
  whole: { alignSelf: 'stretch' },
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
