import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';
import { Icon } from '../../Icon';
import { Text, type TextVariant } from '../../Text';
import type { SwitcherBoard } from './home-switcher-boards';

const CHECK_SIZE = 16;

/** "Blochaus · 40°", and a check on the board you're on. The place shortens; the angle never does. */
export function SwitcherBoardDetail({
  board: { place, angle, isCurrent },
  variant,
  hasCheck,
  placeLines = 1,
}: {
  board: SwitcherBoard;
  variant: TextVariant;
  /** A row draws its check at its trailing edge instead. */
  hasCheck: boolean;
  placeLines?: number;
}) {
  const { systemColors } = useTheme();
  return (
    <View style={styles.line}>
      {place ? (
        <Text variant={variant} color={systemColors.secondaryLabel} numberOfLines={placeLines} style={styles.place}>
          {place}
        </Text>
      ) : null}
      {/* Its own text, so it never shortens. A browser drops a plain space at the start of one. */}
      {angle ? (
        <Text variant={variant} color={systemColors.secondaryLabel} numberOfLines={1} style={styles.angle}>
          {place ? `\u00a0· ${angle}` : angle}
        </Text>
      ) : null}
      {hasCheck && isCurrent ? (
        <View style={styles.check}>
          <Icon name="check.small" size={CHECK_SIZE} color={systemColors.accent} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  line: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  place: {
    flexShrink: 1,
    minWidth: 0,
  },
  angle: {
    flexShrink: 0,
  },
  check: {
    marginStart: spacing[1],
    flexShrink: 0,
  },
});
