import { withAlpha } from '@boardsesh/velvet-tokens';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import type { ReviewClip } from '../../lib/attempts/review';
import type { Archive } from '../../lib/attempts/use-archive';
import { getCachedDateTimeFormat } from '../../lib/intl-formatter-cache';
import { borderRadius, spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
import { AttemptStill } from './AttemptStill';
import type { VideoReview } from './use-video-review';

const tint = [colors.wash, colors.washClear] as const;
const shade = [withAlpha(colors.ground, 0.84), withAlpha(colors.ground, 0.85), colors.ground] as const;

/** Static, low-resolution poster, shared with the strip. Never run a second player
 * for the backdrop. The entire surface is inside the screen's replay mask. */
export function ReviewBackdrop({ archive, clip }: { archive: Archive; clip?: ReviewClip }) {
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={StyleSheet.absoluteFill}
    >
      {clip && !clip.missing ? (
        <AttemptStill
          key={clip.id}
          archive={archive}
          ambient
          attempt={{ ...clip, local: true, coverMs: Math.floor(clip.durationMs / 2) }}
          style={styles.cover}
        />
      ) : null}
      <LinearGradient colors={shade} locations={[0, 0.32, 0.82]} style={StyleSheet.absoluteFill} />
      <LinearGradient colors={tint} style={styles.tint} />
    </View>
  );
}

export function ReviewHeader({ review, position }: { review: VideoReview; position: string }) {
  const { t, i18n } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { screen, busy, clip, count, canAdd } = review;
  const choosing = screen === 'choose';
  const summary = screen === 'summary';
  const watching = screen === 'play' && clip;
  const time = clip?.filmedMs
    ? getCachedDateTimeFormat(i18n.language, {
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
      }).format(clip.filmedMs)
    : t('bulk.unknown');
  const waiting = screen === 'play' ? t('attempts.import') : t('bulk.review');
  const heading = choosing ? t('share.title') : waiting;
  const action = count ? t('bulk.reviewSelection', { number: count }) : t('bulk.overview');
  return (
    <View style={styles.header}>
      <PressableSurface
        onPress={review.back}
        disabled={busy}
        accessibilityLabel={choosing ? common('actions.back') : common('actions.close')}
        style={styles.icon}
      >
        <Icon name={choosing ? 'chevron.left' : 'close'} color={colors.label} size={21} weight="medium" />
      </PressableSurface>
      <View style={styles.heading}>
        {watching ? (
          <>
            <Text variant="headline" accessibilityRole="header" numeric color={colors.label}>
              {position}
            </Text>
            <Text variant="footnote" numberOfLines={2} color={colors.secondaryLabel}>
              {time}
            </Text>
          </>
        ) : (
          <Text variant="title3" accessibilityRole="header" color={colors.label}>
            {heading}
          </Text>
        )}
      </View>
      {watching ? (
        <PressableSurface
          testID="review-overview"
          style={styles.review}
          disabled={busy}
          accessibilityLabel={action}
          onPress={() => review.navigate('summary')}
        >
          <Text variant="subheadline" emphasized color={colors.label} style={styles.reviewText}>
            {action}
          </Text>
        </PressableSurface>
      ) : null}
      {summary && review.canUndo ? (
        <PressableSurface style={styles.icon} accessibilityLabel={t('bulk.undo')} disabled={busy} onPress={review.undo}>
          <Icon name="undo" color={colors.label} size={21} />
        </PressableSurface>
      ) : null}
      {summary ? (
        <PressableSurface
          style={styles.icon}
          accessibilityLabel={t('bulk.more')}
          disabled={!canAdd}
          onPress={review.add}
        >
          <Icon name="plus" color={colors.label} size={23} weight="medium" />
        </PressableSurface>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  cover: { width: '100%', height: '84%', borderRadius: 0 },
  tint: { position: 'absolute', left: 0, right: 0, top: 0, height: '64%' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    minHeight: 64,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  heading: { flex: 1, gap: spacing[1] / 2 },
  icon: { minHeight: 48, minWidth: 48, alignItems: 'center', justifyContent: 'center' },
  review: { minHeight: 48, maxWidth: '40%', justifyContent: 'center', paddingRight: spacing[1] },
  reviewText: {
    backgroundColor: colors.chromeFill,
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
    borderRadius: borderRadius.full,
    overflow: 'hidden',
    textAlign: 'center',
  },
});
