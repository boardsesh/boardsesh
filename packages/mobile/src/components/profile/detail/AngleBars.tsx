import type { ProfileAngleCount } from '@boardsesh/profile-stats';
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../../providers/theme-provider';
import { borderRadius, spacing } from '../../../theme/tokens';
import { Text } from '../../Text';
import { barShare } from '../bar-scale';
import { ProfileCard } from '../ProfileCard';
import { useProfileFormat } from '../use-profile-format';

export type AngleBarsProps = {
  /** `ProfileSummary.angles`, ascending by angle. */
  angles: readonly ProfileAngleCount[];
};

const BAR_HEIGHT = 14;
const BAR_MIN_SHARE = 0.08;
const ANGLE_COLUMN_MIN = 44;
const COUNT_COLUMN_MIN = 28;

/** Sends per wall angle as labelled horizontal bars. The angle and the count are text, the bar repeats them. */
export const AngleBars = memo(function AngleBars({ angles }: AngleBarsProps) {
  const { systemColors } = useTheme();
  const { t, count } = useProfileFormat();
  const max = angles.reduce((best, angle) => Math.max(best, angle.sends), 0);
  const summary = angles
    .map((angle) =>
      t('mobile.profileSummary.grades.angleRowA11y', { angle: angle.angle, sends: count('sends', angle.sends) }),
    )
    .join('. ');
  return (
    <ProfileCard
      title={t('mobile.profileSummary.grades.anglesTitle')}
      headline={t('mobile.profileSummary.grades.anglesHeadline')}
      summaryAccessibilityLabel={`${t('mobile.profileSummary.grades.anglesTitle')}. ${summary}`}
    >
      <View style={styles.chart}>
        {angles.map((angle) => (
          <View
            key={angle.angle}
            style={styles.row}
            accessible
            accessibilityLabel={t('mobile.profileSummary.grades.angleRowA11y', {
              angle: angle.angle,
              sends: count('sends', angle.sends),
            })}
          >
            <Text variant="subheadline" emphasized numeric style={styles.angle}>
              {`${angle.angle}°`}
            </Text>
            <View style={styles.track}>
              <View
                style={[
                  styles.bar,
                  {
                    width: `${barShare(angle.sends, max, BAR_MIN_SHARE) * 100}%`,
                    backgroundColor: systemColors.secondaryLabel,
                  },
                ]}
              />
            </View>
            <Text variant="subheadline" tone="secondary" numeric style={styles.count}>
              {angle.sends}
            </Text>
          </View>
        ))}
      </View>
    </ProfileCard>
  );
});

const styles = StyleSheet.create({
  chart: { marginTop: spacing[3], gap: spacing[1] },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], minHeight: 24 },
  angle: { minWidth: ANGLE_COLUMN_MIN, flexShrink: 0 },
  track: { flex: 1 },
  bar: { height: BAR_HEIGHT, borderRadius: borderRadius.sm },
  count: { minWidth: COUNT_COLUMN_MIN, flexShrink: 0, textAlign: 'right' },
});
