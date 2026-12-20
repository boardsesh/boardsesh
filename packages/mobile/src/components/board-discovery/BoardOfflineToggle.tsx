import { PressableSurface } from '../PressableSurface';
import { memo } from 'react';
import { StyleSheet } from 'react-native';
import { Icon } from '../Icon';
import { ActivityIndicator } from '../ActivityIndicator';
import { useTheme } from '../../providers/theme-provider';
import { opacity, spacing } from '../../theme/tokens';
import type { BoardDownloadState } from './board-offline-state';

type BoardOfflineToggleProps = {
  state: BoardDownloadState;
  onPress: () => void;
  accessibilityLabel: string;
  disabled?: boolean;
};

const HIT_SLOP = { top: spacing[2], bottom: spacing[2], left: spacing[2], right: spacing[2] };

/**
 * Compact plain-RN offline control for a board row — an icon button (never an
 * @expo/ui Host, to keep the FlashList light). Dumb + memoised: it renders the
 * glyph for the primitive `state` and calls `onPress`; the parent owns the
 * toggle logic and the status text. Active download work shows a spinner (no
 * tap target), including the shared finalizing phases after snapshots land.
 */
function BoardOfflineToggleComponent({ state, onPress, accessibilityLabel, disabled }: BoardOfflineToggleProps) {
  const { systemColors, brandColors } = useTheme();

  if (state === 'downloading' || state === 'finalizing') {
    return <ActivityIndicator size="small" style={styles.control} />;
  }

  const resolveIconName = () => {
    if (state === 'downloaded') {
      return 'offline.downloaded' as const;
    }
    if (state === 'pending') {
      return 'offline.pending' as const;
    }
    return 'offline.download' as const;
  };
  const iconName = resolveIconName();
  const iconColor = state === 'downloaded' ? brandColors.primary : systemColors.secondaryLabel;

  return (
    <PressableSurface
      onPress={onPress}
      disabled={disabled}
      hitSlop={HIT_SLOP}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected: state === 'downloaded', disabled: !!disabled }}
      style={[styles.control, disabled && styles.disabled]}
    >
      <Icon name={iconName} size={22} color={iconColor} />
    </PressableSurface>
  );
}

export const BoardOfflineToggle = memo(BoardOfflineToggleComponent);

const styles = StyleSheet.create({
  control: {
    width: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: {
    opacity: opacity.disabled,
  },
});
