import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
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
};

/** One single-line entry of the user drawer's menu groups (app/user-drawer.tsx). */
export function DrawerRow({ icon, title, onPress, showSeparator = true, tintColor, trailing }: DrawerRowProps) {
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
      accessibilityLabel={title}
      style={styles.drawerRow}
    />
  );
}

const styles = StyleSheet.create({
  drawerRow: {
    minHeight: 48,
  },
});
