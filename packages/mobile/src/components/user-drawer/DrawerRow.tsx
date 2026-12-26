import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { opacity } from '../../theme/tokens';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { ListRow } from '../ListRow';

export type DrawerRowProps = {
  icon: IconName;
  title: string;
  onPress: () => void;
  showSeparator?: boolean;
  tintColor?: string;
  trailing?: ReactNode;
  /** Dims the row and ignores taps; it keeps its height, so nothing moves when it turns on. */
  disabled?: boolean;
};

/** One single-line entry of the user drawer's menu groups (app/user-drawer.tsx). */
export function DrawerRow({
  icon,
  title,
  onPress,
  showSeparator = true,
  tintColor,
  trailing,
  disabled = false,
}: DrawerRowProps) {
  const { systemColors } = useTheme();
  const iconColor = tintColor ?? systemColors.label;
  return (
    <ListRow
      title={title}
      leading={<Icon name={icon} size={22} color={iconColor} />}
      trailing={trailing}
      showChevron
      showSeparator={showSeparator}
      separatorInset={16}
      onPress={onPress}
      disabled={disabled}
      accessibilityLabel={title}
      style={disabled ? styles.disabledRow : styles.row}
    />
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 48,
  },
  disabledRow: {
    minHeight: 48,
    opacity: opacity.disabled,
  },
});
