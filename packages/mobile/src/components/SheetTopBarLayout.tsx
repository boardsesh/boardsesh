// The measured row of a top bar: a flank at each edge and the title between them. How the title stays centred, and
// what gives way when room runs short, is at the top of SheetTopBar.tsx.
import React, { useCallback, useState, type ReactNode } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { useTheme } from '../providers/theme-provider';

/** Every tappable thing in the bar is at least this big (HIG and M3 both say 44+). */
export const SHEET_TOP_BAR_TARGET = 44;

/** The bar's own height, so a sheet can budget for it. */
export const SHEET_TOP_BAR_HEIGHT = 56;

/**
 * Yoga shrinks by factor x basis, all in one pass. The factor is this large so that the title loses less than a
 * pixel while a spacer still has room to give: a title one pixel short is already cut with dots.
 */
const GIVES_WAY_FIRST = 10_000;

/** Width of a measured view, rounded up so sub-pixel noise doesn't re-render. */
function useMeasuredWidth(initial: number): [number, (event: LayoutChangeEvent) => void] {
  const [width, setWidth] = useState(initial);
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
  const [measuredLeading, onLeadingLayout] = useMeasuredWidth(SHEET_TOP_BAR_TARGET);
  const [measuredTrailing, onTrailingLayout] = useMeasuredWidth(SHEET_TOP_BAR_TARGET);
  const [barWidth, onBarLayout] = useMeasuredWidth(0);
  // A side with no action counts at its full width whatever a long title has taken of it, so that the spacers
  // don't answer to a width that they change themselves.
  const leadingWidth = leading ? measuredLeading : SHEET_TOP_BAR_TARGET;
  const trailingWidth = trailing ? measuredTrailing : SHEET_TOP_BAR_TARGET;
  // A spacer asks for no more than there is between the actions. Yoga shrinks the spacer and the title in one pass.
  // Where both would end at nothing it grows the title instead, and that pushed the trailing actions off the screen.
  const room = barWidth > 0 ? barWidth - spacing[4] * 2 - spacing[2] * 2 - leadingWidth - trailingWidth : Infinity;
  const balance = (missing: number) => Math.max(0, Math.min(missing, room));

  return (
    <View
      testID="sheet-top-bar-row"
      style={[styles.bar, { paddingHorizontal: spacing[4], borderBottomColor: systemColors.separator }]}
      onLayout={onBarLayout}
    >
      <View
        testID="sheet-top-bar-leading-flank"
        style={leading ? styles.flank : styles.emptyFlank}
        onLayout={onLeadingLayout}
      >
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
          style={[styles.balance, { width: balance(trailingWidth - leadingWidth) }]}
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
          style={[styles.balance, { width: balance(leadingWidth - trailingWidth) }]}
        />
      )}
      <View
        testID="sheet-top-bar-trailing-flank"
        style={[trailing ? styles.flank : styles.emptyFlank, styles.trailingRow, { gap: spacing[2] }]}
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
  // A side with no action keeps the title centred while there is room, and gives way before the title is cut.
  emptyFlank: {
    width: SHEET_TOP_BAR_TARGET,
    flexShrink: GIVES_WAY_FIRST,
  },
  // Centring spacer.
  balance: {
    flexShrink: GIVES_WAY_FIRST,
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
