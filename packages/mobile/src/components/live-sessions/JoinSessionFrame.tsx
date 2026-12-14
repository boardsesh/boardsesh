import type { ReactNode } from 'react';
import { StyleSheet, View, type ColorValue } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { SheetTopBar, type SheetTopBarTrailing } from '../SheetTopBar';
import { Text } from '../Text';

type JoinSessionFrameProps = {
  onClose: () => void;
  /** While a join is in flight, leaving would strand it half done. */
  closeDisabled?: boolean;
  /** The state's one primary action: Join, Try again, Sign in. */
  trailing?: SheetTopBarTrailing;
  children: ReactNode;
};

/**
 * The join-a-crew-session modal's chrome: a close button leading in the top bar
 * and the state's one primary action trailing, so every state, including the
 * dead ends, has an obvious way out. See docs/mobile/mobile-sheets-vs-routes.md,
 * "Where actions go".
 */
export function JoinSessionFrame({ onClose, closeDisabled = false, trailing, children }: JoinSessionFrameProps) {
  const { systemColors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.container, { backgroundColor: systemColors.background, paddingTop: insets.top }]}>
      <SheetTopBar
        title=""
        leading={{ kind: 'close', onPress: onClose, disabled: closeDisabled }}
        trailing={trailing}
      />
      {children}
    </View>
  );
}

/** A centred icon and one line: loading, not found, ended, sign in first. */
export function JoinSessionNotice({
  icon,
  iconColor,
  title,
  children,
}: {
  icon: IconName;
  iconColor: ColorValue;
  title: string;
  children?: ReactNode;
}) {
  return (
    <View style={styles.centered}>
      <Icon name={icon} size={40} color={iconColor} />
      <Text variant="title3" style={styles.centeredTitle}>
        {title}
      </Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[4],
    padding: spacing[6],
  },
  centeredTitle: {
    textAlign: 'center',
  },
});
