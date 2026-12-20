// The summary row at the top of a session's card (verdict §2.1). It scrolls
// with the rows. Line 1 where and how long, line 2 what happened, line 3 only
// when a workout, crew, like or comment exists, counts trailing. One tap
// target: the whole row opens session detail. No board art: the rows below
// draw the climbs.

import { memo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';
import { Icon } from '../../Icon';
import { PressableSurface } from '../../PressableSurface';
import { WorkoutHeadlineChip } from '../../session/workout/WorkoutHeadlineChip';
import type { WorkoutHeadlineView } from '../../session/workout/types';
import { Text } from '../../Text';

export type LogbookSessionSummaryViewProps = {
  /** "Alex's board · 1 h 35 m". */
  where: string | null;
  /** "12 climbs · 8 sends · 3 flashes". */
  what: string | null;
  workout: WorkoutHeadlineView | null;
  /** "with 2 others". */
  crew: string | null;
  upvotes: number;
  comments: number;
  /** The grade strip, when the climber turned it on. */
  gradeStrip?: ReactNode;
  accessibilityLabel: string;
  /** Opens session detail; absent on a day group. */
  onPress?: () => void;
};

export const LogbookSessionSummaryView = memo(function LogbookSessionSummaryView({
  where,
  what,
  workout,
  crew,
  upvotes,
  comments,
  gradeStrip,
  accessibilityLabel,
  onPress,
}: LogbookSessionSummaryViewProps) {
  const { systemColors } = useTheme();
  const hasExtras = workout != null || crew != null || upvotes > 0 || comments > 0;
  const body = (
    <View style={styles.body}>
      {where ? (
        <Text variant="footnote" color={systemColors.secondaryLabel} numberOfLines={2}>
          {where}
        </Text>
      ) : null}
      {what ? (
        <Text variant="subheadline" color={systemColors.label}>
          {what}
        </Text>
      ) : null}
      {gradeStrip}
      {hasExtras ? (
        <View style={styles.extras}>
          {workout ? <WorkoutHeadlineChip headline={workout} /> : null}
          {crew ? (
            <Text variant="caption1" color={systemColors.secondaryLabel} numberOfLines={1} style={styles.crew}>
              {crew}
            </Text>
          ) : null}
          <View style={styles.spacer} />
          {upvotes > 0 ? (
            <View style={styles.count}>
              <Icon name="favorite" size={14} color={systemColors.secondaryLabel} />
              <Text variant="footnote" color={systemColors.secondaryLabel} numeric>
                {upvotes}
              </Text>
            </View>
          ) : null}
          {comments > 0 ? (
            <View style={styles.count}>
              <Icon name="comment" size={14} color={systemColors.secondaryLabel} />
              <Text variant="footnote" color={systemColors.secondaryLabel} numeric>
                {comments}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}
      <View style={[styles.separator, { backgroundColor: systemColors.separator }]} />
    </View>
  );
  if (!onPress) {
    return (
      <View accessible accessibilityLabel={accessibilityLabel}>
        {body}
      </View>
    );
  }
  return (
    <PressableSurface
      feedback="opacity"
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
    >
      {body}
    </PressableSurface>
  );
});

const styles = StyleSheet.create({
  body: {
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
    gap: 2,
  },
  extras: { flexDirection: 'row', alignItems: 'center', columnGap: spacing[2], marginTop: spacing[1] },
  crew: { flexShrink: 1 },
  spacer: { flex: 1 },
  count: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  separator: { height: StyleSheet.hairlineWidth, marginTop: spacing[3], marginEnd: -spacing[4] },
});
