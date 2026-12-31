import type { SessionFeedTickHighlight } from '@boardsesh/shared-schema';
import { memo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { Text } from '../Text';
import { FEED_HERO_MEDIA } from './feed-hero-media';
import { GradeLine } from './GradeLine';

function tickStatusLabel(status: string, t: (key: string) => string): string {
  if (status === 'flash') {
    return t('sessionFeedCard.status.flash');
  }
  if (status === 'send') {
    return t('sessionFeedCard.status.send');
  }
  if (status === 'attempt') {
    return t('sessionFeedCard.status.attempt');
  }
  return status;
}
/** Hero for sessions with no beta: enlarged board art + the hardest send. */
export const SessionFeedHeroView = memo(function SessionFeedHeroView({
  tick,
  displayGrade,
  media,
}: {
  tick: SessionFeedTickHighlight;
  displayGrade: string | null;
  media?: ReactNode;
}) {
  const { t } = useTranslation('feed');
  const { systemColors } = useTheme();

  const statusLabel = tickStatusLabel(tick.status, t);
  const statusIcon: IconName = tick.status === 'flash' ? 'flash' : 'check.small';
  const attemptLabel = tick.attemptCount > 1 ? t('sessionFeedCard.attempts', { count: tick.attemptCount }) : null;

  return (
    <View style={styles.hero}>
      {media ?? (
        <View style={[styles.media, styles.mediaFallback, { backgroundColor: systemColors.fill }]}>
          <Icon name="lightbulb" size={26} color={systemColors.tertiaryLabel} />
        </View>
      )}
      <View style={styles.heroDetails}>
        <Text variant="title3" emphasized numberOfLines={2}>
          {tick.climbName ?? t('sessionFeedCard.unknownClimb')}
        </Text>
        <GradeLine grade={displayGrade} difficulty={tick.difficultyName} angle={tick.angle} />
        {/* Status stays shape-coded (flash glyph vs check) but greyscale, so the
            grade is the only colour beside the art. */}
        <View style={styles.statusRow}>
          {/* Each part stays whole, and the tries go under the status when the two don't fit. */}
          <View style={styles.statusPart}>
            <Icon name={statusIcon} size={13} color={systemColors.secondaryLabel} />
            <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.statusText}>
              {statusLabel}
            </Text>
          </View>
          {attemptLabel ? (
            <View style={styles.statusPart}>
              <Text variant="footnote" color={systemColors.tertiaryLabel}>
                ·
              </Text>
              <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.attempts}>
                {attemptLabel}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  hero: { flexDirection: 'row', gap: spacing[4], marginTop: spacing[3] },
  media: { width: FEED_HERO_MEDIA.width, height: FEED_HERO_MEDIA.height, borderRadius: borderRadius.md },
  mediaFallback: { alignItems: 'center', justifyContent: 'center' },
  heroDetails: { flex: 1, gap: spacing[1], justifyContent: 'center' },
  statusRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing[1] },
  statusPart: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], maxWidth: '100%' },
  attempts: { flexShrink: 1 },
  statusText: { fontWeight: '600' },
});
