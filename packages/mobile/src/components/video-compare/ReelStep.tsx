import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { insetGroupedRowStyles } from '../InsetGroupedList';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';

type ReelStepProps = {
  number: number;
  title: string;
  line: string;
  /** What a tap does: `open.external` leaves the app, `chevron.right` opens the picker. */
  icon: IconName;
  done: boolean;
  busy?: boolean;
  onPress: () => void;
  testID: string;
};

/** One of the numbered steps in "Compare with this reel". A finished one can be tapped again. */
export const ReelStep = memo(function ReelStep({
  number,
  title,
  line,
  icon,
  done,
  busy = false,
  onPress,
  testID,
}: ReelStepProps) {
  const { systemColors, selection } = useTheme();
  return (
    <PressableSurface
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={`${number}. ${title}. ${line}`}
      accessibilityState={{ busy }}
      onPress={onPress}
      disabled={busy}
      feedback="opacity"
      style={insetGroupedRowStyles.row}
    >
      <View style={insetGroupedRowStyles.leading}>
        <View style={[styles.number, { backgroundColor: systemColors.fill }]}>
          {done ? (
            <Icon name="check.small" size={15} color={selection.checkmark} />
          ) : (
            <Text variant="subheadline" emphasized maxFontSizeMultiplier={1.2}>
              {number}
            </Text>
          )}
        </View>
      </View>
      <View style={insetGroupedRowStyles.text}>
        <Text variant="body">{title}</Text>
        <Text variant="subheadline" color={systemColors.secondaryLabel}>
          {line}
        </Text>
      </View>
      {busy ? <ActivityIndicator size="small" /> : <Icon name={icon} size={16} color={systemColors.tertiaryLabel} />}
    </PressableSurface>
  );
});

const styles = StyleSheet.create({
  number: {
    width: 30,
    height: 30,
    borderRadius: borderRadius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
