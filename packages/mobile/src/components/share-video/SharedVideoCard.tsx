import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { PostHogMaskView } from 'posthog-react-native';
import { nowMs } from '../../lib/clock';
import { formatRelativeTime } from '../../lib/format-relative-time';
import { borderRadius, spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { formatClock } from '../video-compare/format-clock';
import { useSpokenTime } from '../video-post/use-spoken-time';

type SharedVideoCardProps = {
  /** Its first frame. Session replay never sees it. */
  still: ReactNode;
  seconds: number;
  /** Null when the file does not say. */
  filmedMs: number | null;
};

/** The video they shared, so they can see which one they are choosing a climb for. */
export function SharedVideoCard({ still, seconds, filmedMs }: SharedVideoCardProps) {
  const { t } = useTranslation('video');
  const spokenTime = useSpokenTime();
  // Another phone's clock can be a few minutes ahead of this one, and nothing was filmed in the future.
  const shown = filmedMs === null ? null : new Date(Math.min(filmedMs, nowMs())).toISOString();
  const filmed = shown === null ? null : t('share.filmed', { when: formatRelativeTime(shown) });
  const said = [t('card.yours'), filmed, spokenTime(Math.round(seconds) * 1000)];
  return (
    <View style={styles.card} accessible accessibilityLabel={said.filter(Boolean).join(', ')}>
      <PostHogMaskView style={styles.still}>{still}</PostHogMaskView>
      <View style={styles.words}>
        <Text variant="headline">{t('card.yours')}</Text>
        <Text variant="subheadline" color={storyColors.secondaryLabel}>
          {[filmed, formatClock(seconds)].filter(Boolean).join(' · ')}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], paddingHorizontal: spacing[4] },
  still: {
    width: 60,
    height: 80,
    borderRadius: borderRadius.md,
    overflow: 'hidden',
    backgroundColor: storyColors.quiet,
  },
  words: { flex: 1, minWidth: 0, gap: spacing[1] },
});
