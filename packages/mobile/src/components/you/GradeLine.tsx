import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ProfileGradePill } from '../profile/ProfileGradePill';
import { Text } from '../Text';
import { gradeBadgeColor } from './profile-chart-colors';

/** A climb's grade as a pill, then its angle. */
export function GradeLine({
  grade,
  difficulty,
  angle,
}: {
  grade: string | null;
  /** The grade as the board has it, for its colour. */
  difficulty: string | null | undefined;
  angle: number | null | undefined;
}) {
  const { t: tVideo } = useTranslation('video');
  const { systemColors } = useTheme();
  if (!grade && angle == null) {
    return null;
  }
  return (
    <View style={styles.gradeLine}>
      {grade ? <ProfileGradePill grade={grade} color={gradeBadgeColor(difficulty ?? grade)} isOnTextLine /> : null}
      {angle == null ? null : (
        <Text variant="subheadline" color={systemColors.secondaryLabel}>
          {tVideo('compare.angle', { angle })}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  gradeLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing[2] },
});
