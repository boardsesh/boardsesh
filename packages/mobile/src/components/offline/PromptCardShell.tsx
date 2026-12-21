// The chrome every one-prompt-slot card shares: the offline nudges and the
// session summary's Strava offer. Purely presentational: icon, title, and
// whatever body and actions the caller puts inside.
//
// No animation, so it is Reduce-Motion-safe by construction; the post-session
// screen already has a hero animation running when a prompt appears.

import { memo, type ReactNode } from 'react';
import { StyleSheet, View, type ColorValue, type StyleProp, type ViewStyle } from 'react-native';
import { Text } from '../Text';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';

export type PromptCardShellProps = {
  icon: IconName;
  viewRef?: React.Ref<React.ComponentRef<typeof View>>;
  onLayout?: () => void;
  /** Defaults to the brand accent. */
  iconColor?: ColorValue;
  /** Already-translated. */
  title: string;
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

function PromptCardShellComponent({
  icon,
  iconColor,
  title,
  children,
  style,
  testID,
  viewRef,
  onLayout,
}: PromptCardShellProps) {
  const { brandColors, systemColors } = useTheme();
  return (
    <View
      ref={viewRef}
      onLayout={onLayout}
      testID={testID}
      style={[
        styles.card,
        { backgroundColor: systemColors.secondaryBackground, borderColor: systemColors.separator },
        style,
      ]}
    >
      <View style={styles.header}>
        <Icon name={icon} size={22} color={iconColor ?? brandColors.primary} />
        <Text variant="headline" style={styles.title}>
          {title}
        </Text>
      </View>
      {children}
    </View>
  );
}

export const PromptCardShell = memo(PromptCardShellComponent);

const styles = StyleSheet.create({
  card: {
    borderRadius: borderRadius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing[4],
    gap: spacing[2],
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  title: {
    flexShrink: 1,
  },
});
