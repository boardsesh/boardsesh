import { memo } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { topBarFor } from '../../theme/top-bar';
import { spacing } from '../../theme/tokens';
import { ChromeIconButton } from '../ChromeIconButton';
import { LargeContentViewer } from '../LargeContentViewer';
import { PressableSurface } from '../PressableSurface';
import { SHEET_TOP_BAR_HEIGHT } from '../SheetTopBar';
import { Text } from '../Text';
import { resolveTopBarActionLook, type TopBarActionColors, type TopBarTrailingKind } from '../top-bar-action-look';
import { storyColors } from './story-palette';

// SheetTopBar's layout and metrics (close leading, one action trailing, 56pt, 16pt margins)
// in the story's fixed dark colours. SheetTopBar itself reads the theme's system colours,
// which follow the device's appearance and would draw dark glyphs on a light phone.

export type StoryTopBarAction = {
  label: string;
  /** `forward` moves on (Next); `send` hands the story to someone else (Share). */
  kind: Extract<TopBarTrailingKind, 'forward' | 'send'>;
  onPress: () => void;
  prominent?: boolean;
  /** A spinner stands in for the label, in the label's own space, and taps are swallowed. */
  loading?: boolean;
  accessibilityLabel?: string;
};

const COLORS: TopBarActionColors = {
  label: storyColors.label,
  primary: storyColors.fill,
  onPrimary: storyColors.onFill,
  error: storyColors.error,
};

const TrailingAction = memo(function TrailingAction({ action }: { action: StoryTopBarAction }) {
  const { variant } = useTheme();
  const spec = topBarFor(variant);
  const { label, kind, onPress, prominent = false, loading = false, accessibilityLabel } = action;
  const look = resolveTopBarActionLook(spec, COLORS, { kind, prominent, surface: 'sheet' });
  const capsule = look.filled
    ? {
        backgroundColor: look.fillColor,
        height: spec.confirmHeight,
        borderRadius: spec.confirmHeight / 2,
        paddingHorizontal: spec.confirmPaddingHorizontal,
      }
    : null;
  return (
    <PressableSurface
      onPress={onPress}
      disabled={loading}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: loading, busy: loading }}
      style={[styles.actionTarget, { minHeight: spec.iconTarget, minWidth: spec.iconTarget }]}
    >
      <View style={[styles.capsule, capsule]}>
        <LargeContentViewer title={accessibilityLabel ?? label} onActivate={loading ? undefined : onPress}>
          {/* The label stays while loading, only hidden, so the action keeps its width. */}
          <Text
            variant="label"
            color={look.labelColor}
            numberOfLines={1}
            maxFontSizeMultiplier={spec.labelMaxFontScale}
            style={[look.fontWeight ? { fontWeight: look.fontWeight } : null, loading ? styles.hidden : null]}
          >
            {label}
          </Text>
        </LargeContentViewer>
        {loading ? (
          <View style={styles.spinner}>
            <ActivityIndicator size="small" color={look.labelColor} />
          </View>
        ) : null}
      </View>
    </PressableSurface>
  );
});

export type StoryTopBarProps = {
  closeLabel: string;
  onClose: () => void;
  trailing: StoryTopBarAction | null;
};

/** Close on the leading edge, the page's one action on the trailing edge, nothing under the content. */
export const StoryTopBar = memo(function StoryTopBar({ closeLabel, onClose, trailing }: StoryTopBarProps) {
  // The close sits in a circle where the variant draws one (iOS 26); Material's is bare.
  const filledClose = topBarFor(useTheme().variant).glyphFilled;
  return (
    <View style={styles.bar}>
      <ChromeIconButton
        icon="close"
        onPress={onClose}
        accessibilityLabel={closeLabel}
        color={storyColors.label}
        style={filledClose ? styles.close : null}
      />
      {trailing ? <TrailingAction action={trailing} /> : null}
    </View>
  );
});

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: SHEET_TOP_BAR_HEIGHT,
    paddingHorizontal: spacing[4],
  },
  close: { backgroundColor: storyColors.chromeFill },
  actionTarget: { justifyContent: 'center' },
  capsule: { justifyContent: 'center', alignItems: 'center' },
  hidden: { opacity: 0 },
  spinner: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
});
