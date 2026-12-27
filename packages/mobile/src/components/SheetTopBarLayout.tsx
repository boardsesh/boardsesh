// The measured row of a top bar: a flank at each edge and the title between them. How the title stays centred, and
// what gives way when room runs short, is at the top of SheetTopBar.tsx.
import React, { useCallback, useState, type ReactNode } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { useTheme } from '../providers/theme-provider';

/** Every tappable thing in the bar is at least this big (HIG and M3 both say 44+). */
export const SHEET_TOP_BAR_TARGET = 44;

/** The bar's own height, so a sheet can budget for it. */
export const SHEET_TOP_BAR_HEIGHT = 56;

/** Width of a measured view, rounded up so sub-pixel noise doesn't re-render. */
function useMeasuredWidth(): [number, (event: LayoutChangeEvent) => void] {
  const [width, setWidth] = useState(0);
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const measured = Math.ceil(event.nativeEvent.layout.width);
    setWidth((previous) => (previous === measured ? previous : measured));
  }, []);
  return [width, onLayout];
}

/** Measured top-bar chassis, including editable titles such as the climb name. */
export const SheetTopBarLayout = React.memo(function SheetTopBarLayout({
  leading,
  center,
  trailing,
  accentColor,
  titleAlign = 'center',
}: {
  leading?: ReactNode;
  center: ReactNode;
  trailing?: ReactNode;
  accentColor?: string | null;
  titleAlign?: 'center' | 'start';
}) {
  const { systemColors, spacing, borderRadius } = useTheme();
  const hasAccent = accentColor !== undefined;
  const isAtStart = hasAccent || titleAlign === 'start';
  const [leadingWidth, onLeadingLayout] = useMeasuredWidth();
  const [trailingWidth, onTrailingLayout] = useMeasuredWidth();

  return (
    <View style={[styles.bar, { paddingHorizontal: spacing[4], borderBottomColor: systemColors.separator }]}>
      <View testID="sheet-top-bar-leading-flank" style={styles.flank} onLayout={onLeadingLayout}>
        {leading}
      </View>
      {hasAccent ? (
        <View
          testID="sheet-top-bar-accent"
          style={[
            styles.accent,
            { borderRadius: borderRadius.sm, backgroundColor: accentColor ?? systemColors.separator },
          ]}
        />
      ) : null}
      {isAtStart ? null : (
        <View
          testID="sheet-top-bar-leading-balance"
          style={[styles.balance, { width: Math.max(0, trailingWidth - leadingWidth) }]}
        />
      )}
      <View
        testID="sheet-top-bar-title"
        style={[styles.titles, isAtStart ? styles.startAligned : null, { marginHorizontal: spacing[2] }]}
      >
        {center}
      </View>
      {isAtStart ? null : (
        <View
          testID="sheet-top-bar-trailing-balance"
          style={[styles.balance, { width: Math.max(0, leadingWidth - trailingWidth) }]}
        />
      )}
      <View
        testID="sheet-top-bar-trailing-flank"
        style={[styles.flank, styles.trailingRow, { gap: spacing[2] }]}
        onLayout={onTrailingLayout}
      >
        {trailing}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: SHEET_TOP_BAR_HEIGHT,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  // The actions never shrink: the title gives way instead.
  flank: {
    flexShrink: 0,
    minWidth: SHEET_TOP_BAR_TARGET,
  },
  trailingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  // Centring spacer. Its huge shrink factor makes it give way before the title
  // does (Yoga shrinks by factor x basis).
  balance: {
    flexShrink: 1000,
  },
  titles: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    alignItems: 'center',
  },
  startAligned: {
    alignItems: 'flex-start',
  },
  accent: {
    width: 4,
    height: 32,
  },
});
