import { memo, useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { PinToggle } from '../search/PinToggle';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';

export type GymFinderFacetRowProps<Value> = {
  label: string;
  /** Gyms in view this option would show. Zero dims the row; it stays tappable to undo a pick. */
  count: number;
  selected: boolean;
  /** Handed back to `onToggle`, so a list of rows shares one handler. */
  value: Value;
  onToggle: (value: Value) => void;
  /** A board type's pin for the chip row; other facets have none. */
  pin?: { pinned: boolean; onToggle: (value: Value) => void };
  testID?: string;
};

function GymFinderFacetRowComponent<Value>({
  label,
  count,
  selected,
  value,
  onToggle,
  pin,
  testID,
}: GymFinderFacetRowProps<Value>) {
  const { systemColors, brandColors } = useTheme();
  const onPress = useCallback(() => onToggle(value), [onToggle, value]);
  const onTogglePin = pin?.onToggle;
  const onPin = useCallback(() => onTogglePin?.(value), [onTogglePin, value]);
  return (
    <View style={[styles.row, { borderBottomColor: systemColors.separator }]}>
      <PressableSurface
        onPress={onPress}
        feedback="opacity"
        accessibilityRole="checkbox"
        accessibilityState={{ checked: selected }}
        accessibilityLabel={`${label}, ${count}`}
        style={[styles.option, count === 0 && !selected ? styles.dimmed : null]}
        testID={testID}
      >
        <Text variant="body" numberOfLines={1} style={styles.label}>
          {label}
        </Text>
        <Text variant="body" tone="secondary">
          {count}
        </Text>
        <View style={styles.check}>
          {selected ? <Icon name="check.small" size={17} color={brandColors.primary} weight="semibold" /> : null}
        </View>
      </PressableSurface>
      {pin ? <PinToggle pinned={pin.pinned} onToggle={onPin} label={label} /> : null}
    </View>
  );
}

/** One option in the Filters sheet: its name, the gyms it would show, a ✓ when picked. */
export const GymFinderFacetRow = memo(GymFinderFacetRowComponent) as typeof GymFinderFacetRowComponent;

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  option: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    minHeight: 44,
    paddingVertical: spacing[2],
  },
  dimmed: { opacity: 0.5 },
  label: { flex: 1 },
  check: { width: 20, alignItems: 'center' },
});
