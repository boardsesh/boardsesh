import type { SessionFeedItem } from '@boardsesh/shared-schema';
import { memo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { Card } from '../Card';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { WorkoutHeadlineChip } from '../session/workout/WorkoutHeadlineChip';
import type { WorkoutHeadlineView } from '../session/workout/types';
import { workoutHeadlineText } from '../session/workout/workout-summary-format';

export type SessionFeedCardViewProps = {
  session: SessionFeedItem;
  metaLine: string;
  displayHardestGrade: string | null;
  /** How long the session was ("1h 12m"), when that is known. */
  duration?: string | null;
  onPress: () => void;
  workoutHeadline?: WorkoutHeadlineView;
  avatars: ReactNode;
  hero?: ReactNode;
  gradeStrip?: ReactNode;
  social?: ReactNode;
};

/** Shared card presentation. Live actions, media and votes are supplied by its owner. */
export const SessionFeedCardView = memo(function SessionFeedCardView({
  session,
  metaLine,
  displayHardestGrade,
  duration = null,
  onPress,
  workoutHeadline,
  avatars,
  hero,
  gradeStrip,
  social,
}: SessionFeedCardViewProps) {
  const { t } = useTranslation('feed');
  const { t: tSession } = useTranslation('session');
  const { systemColors } = useTheme();
  const names = session.participants
    .map((participant) => participant.displayName)
    .filter(Boolean)
    .join(', ');
  const title = names || t('sessionFeedCard.climbCount', { count: session.tickCount });
  const stats = [
    { label: tSession('summary.sends'), amount: String(session.totalSends) },
    session.totalFlashes > 0 ? { label: tSession('summary.flashes'), amount: String(session.totalFlashes) } : null,
    displayHardestGrade ? { label: t('sessionFeedCard.hardest'), amount: displayHardestGrade } : null,
    duration ? { label: tSession('mobile.session.inStatsDuration'), amount: duration } : null,
  ].filter((stat) => stat !== null);
  const cardAccessibilityLabel = [
    title,
    metaLine,
    t('sessionFeedCard.sendsCount', { count: session.totalSends }),
    session.totalFlashes > 0 ? t('sessionFeedCard.flashesCount', { count: session.totalFlashes }) : null,
    displayHardestGrade ? t('sessionFeedCard.hardestGrade', { grade: displayHardestGrade }) : null,
    duration,
    workoutHeadline ? workoutHeadlineText(workoutHeadline, tSession).spoken : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <View testID="session-feed-card" style={styles.wrapper}>
      <Card>
        {/* Header opens the SESSION; the hero opens the beta video (when present)
            or the hardest-send CLIMB. Two tap targets so session detail stays
            reachable. */}
        <PressableSurface
          onPress={onPress}
          feedback="opacity"
          accessibilityRole="button"
          accessibilityLabel={cardAccessibilityLabel}
          accessibilityHint={t('sessionFeedCard.openHint')}
          style={styles.heroPressable}
        >
          <View style={styles.header}>
            {avatars}
            <View style={styles.headerText}>
              <Text variant="headline" numberOfLines={1}>
                {title}
              </Text>
              <Text variant="footnote" color={systemColors.secondaryLabel} numberOfLines={1}>
                {metaLine}
              </Text>
            </View>
          </View>

          {workoutHeadline ? (
            <View style={styles.workoutChip}>
              <WorkoutHeadlineChip headline={workoutHeadline} />
            </View>
          ) : null}

          {session.goal ? (
            <View style={styles.goal}>
              <Icon name="flag" size={13} color={systemColors.secondaryLabel} />
              <Text variant="footnote" color={systemColors.secondaryLabel} numberOfLines={2} style={styles.flex}>
                {session.goal}
              </Text>
            </View>
          ) : null}

          {/* What the session came to. Wraps at a large text size: a grade is never cut. */}
          <View style={styles.stats}>
            {stats.map(({ label, amount }) => (
              <View key={label}>
                <Text variant="title3" emphasized color={systemColors.label}>
                  {amount}
                </Text>
                <Text variant="footnote" color={systemColors.secondaryLabel}>
                  {label}
                </Text>
              </View>
            ))}
          </View>
        </PressableSurface>

        {/* The session's grade SPREAD — the "this is a session" signal the
            single-climb hero can't carry. Self-hides unless there are 2+ grades. */}
        {gradeStrip}

        {hero}

        <View style={[styles.divider, { backgroundColor: systemColors.separator }]} />

        <View style={styles.footer}>{social}</View>
      </Card>
    </View>
  );
});

const styles = StyleSheet.create({
  wrapper: { marginHorizontal: spacing[4], marginTop: spacing[3] },
  heroPressable: {
    margin: -spacing[1],
    padding: spacing[1],
    borderRadius: borderRadius.md,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  headerText: { flex: 1 },
  workoutChip: { marginTop: spacing[2] },
  goal: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], marginTop: spacing[2] },
  stats: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing[6], rowGap: spacing[2], marginTop: spacing[3] },
  divider: { height: StyleSheet.hairlineWidth, marginTop: spacing[3] },
  // The buttons are 44pt tall with room of their own: out over the card's padding, so the row is as tall as they are
  // and the first glyph stands at the card's text edge.
  footer: { marginHorizontal: -spacing[2], marginBottom: -spacing[3] },
  flex: { flex: 1 },
});
