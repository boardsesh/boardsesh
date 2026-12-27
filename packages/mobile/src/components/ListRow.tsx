import { type ReactNode } from 'react';
import { View, StyleSheet, type AccessibilityState, type ViewStyle } from 'react-native';
import { Text } from './Text';
import { hidesNavigationChevron, NavigationChevron } from './NavigationChevron';
import { PressableSurface } from './PressableSurface';
import { hapticLight } from '../lib/haptics';
import { useTheme } from '../providers/theme-provider';

type ListRowProps = {
  title: string;
  subtitle?: string;
  leading?: ReactNode;
  trailing?: ReactNode;
  /**
   * Where `trailing` sits. `'end'` (the default) is beside the title, on one
   * line that never wraps. `'below'` gives it its own full-width line under the
   * title, for actions that must stay reachable when long labels (German) or
   * large text sizes would otherwise squeeze the title away and clip a button.
   */
  trailingPlacement?: 'end' | 'below';
  /** Marks a row that opens another screen. Liquid Glass only: see `NavigationChevron`. */
  showChevron?: boolean;
  onPress?: () => void;
  haptic?: boolean;
  showSeparator?: boolean;
  separatorInset?: number;
  /** Less than the usual 16 at the end, for a row with a control of its own beside it. */
  endPadding?: number;
  style?: ViewStyle;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  /** Let the subtitle wrap onto more lines instead of truncating to one. */
  wrapSubtitle?: boolean;
  /** e.g. `{ busy: true, disabled: true }` while the row's action is in flight. */
  accessibilityState?: AccessibilityState;
  /**
   * With `onPress`: ignore presses (no haptic, no press highlight, no
   * `onPress`) and report `disabled` to assistive tech, while staying the same
   * button with the same label, so screen-reader focus stays on it. The row
   * does not dim, unlike `PressableSurface`'s `disabled`: for a row briefly
   * inert while another action in its sheet runs.
   */
  disabled?: boolean;
  testID?: string;
};

export function ListRow({
  title,
  subtitle,
  leading,
  trailing,
  trailingPlacement = 'end',
  showChevron = false,
  onPress,
  haptic = true,
  showSeparator = true,
  separatorInset = 16,
  endPadding,
  style,
  accessibilityLabel,
  accessibilityHint,
  wrapSubtitle = false,
  accessibilityState,
  disabled = false,
  testID,
}: ListRowProps) {
  const { systemColors, variant } = useTheme();

  const handlePress = () => {
    if (disabled) {
      return;
    }
    if (haptic) {
      hapticLight();
    }
    onPress?.();
  };

  const content = (
    <>
      <View style={endPadding === undefined ? styles.row : [styles.row, { paddingEnd: endPadding }]}>
        {leading && <View style={styles.leading}>{leading}</View>}
        <View style={styles.textContainer}>
          <Text variant="body" numberOfLines={1}>
            {title}
          </Text>
          {subtitle && (
            <Text
              tone="secondary"
              variant="subheadline"
              style={styles.subtitle}
              numberOfLines={wrapSubtitle ? undefined : 1}
            >
              {subtitle}
            </Text>
          )}
          {trailing && trailingPlacement === 'below' ? <View style={styles.trailingBelow}>{trailing}</View> : null}
        </View>
        {trailing && trailingPlacement === 'end' ? <View style={styles.trailing}>{trailing}</View> : null}
        {showChevron && !hidesNavigationChevron(variant) && (
          <View style={styles.chevron}>
            <NavigationChevron size={14} />
          </View>
        )}
      </View>
      {showSeparator && (
        <View
          style={[
            styles.separator,
            { marginStart: separatorInset + (leading ? 48 : 0), backgroundColor: systemColors.separator },
          ]}
        />
      )}
    </>
  );

  if (onPress) {
    return (
      <PressableSurface
        testID={testID}
        onPress={handlePress}
        feedback={disabled ? 'none' : 'opacity'}
        opacityTo={0.7}
        android_ripple={disabled ? INERT_RIPPLE : undefined}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? title}
        accessibilityHint={accessibilityHint}
        accessibilityState={disabled ? { ...accessibilityState, disabled: true } : accessibilityState}
        style={[styles.container, style]}
      >
        {content}
      </PressableSurface>
    );
  }

  return (
    <View testID={testID} style={[styles.container, style]}>
      {content}
    </View>
  );
}

/** An inert row shows no press: iOS drops its highlight, Android its ripple. */
const INERT_RIPPLE = { color: 'transparent' } as const;

const styles = StyleSheet.create({
  container: {
    backgroundColor: 'transparent',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    minHeight: 44,
  },
  leading: {
    marginEnd: 12,
    width: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textContainer: {
    flex: 1,
    justifyContent: 'center',
  },
  subtitle: {
    marginTop: 2,
  },
  trailing: {
    marginStart: 8,
  },
  trailingBelow: {
    marginTop: 8,
  },
  chevron: {
    marginStart: 4,
  },
  separator: {
    // backgroundColor is applied inline from systemColors.separator so it
    // adapts to the colour scheme on both platforms (the iOS PlatformColor
    // value is dark-mode-correct; the static rgba here was light-mode only).
    height: StyleSheet.hairlineWidth,
  },
});
