// A session's pinned row in the Logbook (epic #8761, verdict §2.1): one line,
// 44 pt. Date or name, the time range, then "3 of 12" under a filter, the
// hardest send in its grade colour and, on Liquid Glass, a chevron. In the list it is a washed
// chip like the day divider it replaces; as FlashList's sticky copy it spans
// the width on an opaque ground so rows never show through. A day group (no
// session) is the same row, but opens nothing. The grade never truncates: the
// date shrinks first, and at accessibility sizes the trailing group takes its
// own line.

import { memo, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '../../../providers/theme-provider';
import { withAlpha } from '../../../theme/colors';
import { borderRadius, spacing } from '../../../theme/tokens';
import { selectByVariant } from '../../../theme/variants';
import { BRAND_CHIP_WASH_ALPHA } from '../../../theme/variants/variant-tokens';
import { AppMenu } from '../../AppMenu';
import type { AppMenuAction } from '../../AppMenu.types';
import { hidesNavigationChevron, NavigationChevron } from '../../NavigationChevron';
import { PressableSurface } from '../../PressableSurface';
import { StatusPill } from '../../StatusPill';
import { Text } from '../../Text';

const HEADER_MIN_HEIGHT = 44;

export type LogbookSessionHeaderViewProps = {
  /** "Today", "Sat 14 Dec", the session's name, or "Now". */
  leading: string;
  /** The leading text is a name the climber gave (drawn a step larger). */
  leadingIsName: boolean;
  /** Time range, date under a name, or "Imported from Kilter"; null to hide. */
  secondary: string | null;
  /** "3 of 12" under a filter. */
  caption: string | null;
  gradeLabel: string | null;
  gradeColor: string;
  /** "Live · 42 min" on your own running session. */
  liveLabel: string | null;
  /** Opens session detail: draws the chevron on Liquid Glass. Day groups are not openable. */
  openable: boolean;
  /** Drawn as FlashList's sticky copy. */
  pinned: boolean;
  /** Accessibility text size: the trailing group drops to its own line. */
  stacked: boolean;
  accessibilityLabel: string;
  onPress?: () => void;
  /** Long-press menu (your own session): Rename, Edit session, Share. */
  menuActions?: AppMenuAction[];
  onSelectMenuAction?: (index: number) => void;
  menuKey?: string;
};

export const LogbookSessionHeaderView = memo(function LogbookSessionHeaderView({
  leading,
  leadingIsName,
  secondary,
  caption,
  gradeLabel,
  gradeColor,
  liveLabel,
  openable,
  pinned,
  stacked,
  accessibilityLabel,
  onPress,
  menuActions,
  onSelectMenuAction,
  menuKey,
}: LogbookSessionHeaderViewProps) {
  const { brandColors: brand, systemColors, variant, m3SurfaceContainers } = useTheme();
  const washColor = withAlpha(brand.primaryFill, BRAND_CHIP_WASH_ALPHA.logbookDay);
  const containerStyle = selectByVariant<StyleProp<ViewStyle>>(variant, {
    liquidGlass: pinned
      ? [styles.pinned, { backgroundColor: systemColors.background, borderBottomColor: systemColors.separator }]
      : [styles.chip, { backgroundColor: washColor }],
    material: pinned ? [styles.pinned, { borderBottomColor: systemColors.separator }] : [styles.materialRow],
  });
  // Material fills the pinned row on its target, not on the content inside it,
  // which would cover the ripple.
  const targetStyle = selectByVariant<StyleProp<ViewStyle>>(variant, {
    liquidGlass: styles.fill,
    material: pinned ? [styles.fill, { backgroundColor: m3SurfaceContainers.low }] : styles.fill,
  });

  // Material drops the stacked second line when nothing is left to draw on it.
  const showsTrailingLine = !hidesNavigationChevron(variant) || Boolean(caption || liveLabel || gradeLabel);
  const trailing = (
    <>
      {caption ? (
        <Text variant="caption1" emphasized color={brand.primaryStrong} style={styles.noShrink}>
          {caption}
        </Text>
      ) : null}
      {liveLabel ? <StatusPill tone="live" icon="record" label={liveLabel} /> : null}
      {gradeLabel ? (
        <Text variant="subheadline" numeric style={[styles.grade, { color: gradeColor }]}>
          {gradeLabel}
        </Text>
      ) : null}
      {openable ? <NavigationChevron size={13} /> : null}
    </>
  );
  const leadingText = (
    <Text
      variant={leadingIsName ? 'headline' : 'subheadline'}
      color={systemColors.label}
      numberOfLines={stacked ? 2 : 1}
      style={styles.leading}
    >
      {leading}
    </Text>
  );
  const content = stacked ? (
    <View style={styles.stack}>
      {leadingText}
      {showsTrailingLine ? (
        <View style={styles.line}>
          <View style={styles.spacer} />
          {trailing}
        </View>
      ) : null}
    </View>
  ) : (
    <View style={styles.line}>
      {leadingText}
      {secondary ? (
        <Text variant="footnote" color={systemColors.secondaryLabel} numberOfLines={1} style={styles.secondary}>
          {secondary}
        </Text>
      ) : null}
      <View style={styles.spacer} />
      {trailing}
    </View>
  );

  // Pinned on Liquid Glass: the chip's wash over the opaque ground, same colour pinned or not.
  const showPinnedWash = pinned && selectByVariant(variant, { liquidGlass: true, material: false });
  const body: ReactNode = (
    <View style={containerStyle}>
      {showPinnedWash ? (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: washColor }]} />
      ) : null}
      {content}
    </View>
  );
  const row = onPress ? (
    <PressableSurface
      feedback="opacity"
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={targetStyle}
    >
      {body}
    </PressableSurface>
  ) : (
    <View accessible accessibilityRole="header" accessibilityLabel={accessibilityLabel} style={targetStyle}>
      {body}
    </View>
  );
  if (menuActions && menuActions.length > 0 && onSelectMenuAction) {
    return (
      <AppMenu
        actions={menuActions}
        onSelectIndex={onSelectMenuAction}
        trigger="longPress"
        menuKey={menuKey}
        accessibilityLabel={accessibilityLabel}
      >
        {row}
      </AppMenu>
    );
  }
  return row;
});

const styles = StyleSheet.create({
  // Fill the hold menu's horizontal container, so the grade stays at the trailing edge.
  fill: { flexGrow: 1, flexShrink: 1 },
  chip: {
    minHeight: HEADER_MIN_HEIGHT,
    justifyContent: 'center',
    marginHorizontal: spacing[4],
    marginTop: spacing[3],
    paddingHorizontal: spacing[3],
    borderRadius: borderRadius.md,
  },
  materialRow: {
    minHeight: HEADER_MIN_HEIGHT,
    justifyContent: 'center',
    marginTop: spacing[3],
    paddingHorizontal: spacing[4],
  },
  pinned: {
    // As tall as the list cell (chip plus its top margin), so FlashList's push
    // hand-off lines up, and opaque all the way so no row shows above it.
    minHeight: HEADER_MIN_HEIGHT + spacing[3],
    justifyContent: 'center',
    // Line up with the chip's text: chip margin + chip padding.
    paddingHorizontal: spacing[4] + spacing[3],
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  line: { flexDirection: 'row', alignItems: 'center', columnGap: spacing[2] },
  stack: { paddingVertical: spacing[2], rowGap: spacing[1] },
  leading: { fontWeight: '600', flexShrink: 1 },
  secondary: { flexShrink: 2 },
  spacer: { flex: 1 },
  noShrink: { flexShrink: 0 },
  grade: { fontWeight: '700', flexShrink: 0 },
});
