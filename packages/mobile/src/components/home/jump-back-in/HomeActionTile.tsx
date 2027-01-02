import { memo, useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { hapticLight } from '../../../lib/haptics';
import { useTheme } from '../../../providers/theme-provider';
import { withAlpha } from '../../../theme/colors';
import { cardCorners, spacing } from '../../../theme/tokens';
import { textStyles as fallbackTextStyles } from '../../../theme/typography';
import { Icon } from '../../Icon';
import type { IconName } from '../../icon-map';
import { quickTileTitleMaxScale } from '../../playlist/discover-quick-grid-layout';
import { PressableSurface } from '../../PressableSurface';
import { QUICK_TILE_HEIGHT, useQuickTileTitleWidth } from '../../QuickTile';
import { Text } from '../../Text';
import { homeActionTileLayout } from './home-action-tile-layout';

/** The art of the filled tile: the same violet, a quarter darker. */
const DARKER_FILL = 'rgba(0, 0, 0, 0.25)';
const DOT_SIZE = 8;
/** The art of the quiet tile: the violet as a wash over the card. */
const WASH = 0.2;

export type HomeActionTileProps = {
  icon: IconName;
  title: string;
  /** A line under the title. It wraps, and is never cut. */
  detail?: string | null;
  /** Something is going on right now: an amber dot before `detail`, which says it in words. */
  isLive?: boolean;
  /** The one filled button on Home. */
  filled?: boolean;
  /** Still the way to climb, but something above it is filled now. */
  tonal?: boolean;
  accessibilityLabel: string;
  accessibilityHint?: string;
  onPress: () => void;
  testID: string;
};

/**
 * Climb and Session, at the head of Home's quick tiles: the same tile, with an icon for art and a bigger title. In a
 * `QuickTileGrid`, which says how wide the title can be.
 */
export const HomeActionTile = memo(function HomeActionTile({
  icon,
  title,
  detail,
  isLive = false,
  filled = false,
  tonal = false,
  accessibilityLabel,
  accessibilityHint,
  onPress,
  testID,
}: HomeActionTileProps) {
  const { systemColors, brandColors, textStyles } = useTheme();
  const quickTitleWidth = useQuickTileTitleWidth();
  const sizeOf = (variant: 'subheadline' | 'footnote' | 'caption1') =>
    textStyles[variant].fontSize ?? fallbackTextStyles[variant].fontSize;
  const { titleVariant, artWidth, inset, textWidth } = homeActionTileLayout(title, quickTitleWidth, {
    subheadline: sizeOf('subheadline'),
    footnote: sizeOf('footnote'),
  });
  const detailWidth = Math.max(0, textWidth - (isLive ? DOT_SIZE + spacing[1] : 0));
  const wash = withAlpha(brandColors.primaryFill, WASH);
  const resolveColors = () => {
    if (filled) {
      return { label: brandColors.onPrimary, tile: brandColors.primaryFill };
    }
    return tonal
      ? { label: brandColors.primaryStrong, tile: wash }
      : { label: systemColors.label, tile: systemColors.secondaryBackground };
  };
  const { label: color, tile: tileColor } = resolveColors();
  const handlePress = useCallback(() => {
    hapticLight();
    onPress();
  }, [onPress]);
  return (
    <PressableSurface
      onPress={handlePress}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      style={[styles.tile, { backgroundColor: tileColor }]}
      testID={testID}
    >
      <View style={[styles.art, { width: artWidth, backgroundColor: filled ? DARKER_FILL : wash }]}>
        <Icon
          name={icon}
          size={24}
          color={filled ? brandColors.onPrimary : brandColors.primaryStrong}
          maxFontSizeMultiplier={1}
        />
      </View>
      <View style={[styles.text, { paddingHorizontal: inset }]}>
        <Text
          variant={titleVariant}
          emphasized
          color={color}
          maxFontSizeMultiplier={quickTileTitleMaxScale(title, textWidth, sizeOf(titleVariant))}
        >
          {title}
        </Text>
        {detail ? (
          <View style={styles.detail}>
            {isLive ? (
              <View style={[styles.dot, { backgroundColor: brandColors.live }]} testID="home-board-live-dot" />
            ) : null}
            <Text
              variant="caption1"
              color={filled ? color : systemColors.secondaryLabel}
              maxFontSizeMultiplier={quickTileTitleMaxScale(detail, detailWidth, sizeOf('caption1'))}
              style={styles.shrink}
            >
              {detail}
            </Text>
          </View>
        ) : null}
      </View>
    </PressableSurface>
  );
});

const styles = StyleSheet.create({
  tile: {
    // As tall as the tile beside it, when that one has more lines.
    flexGrow: 1,
    minHeight: QUICK_TILE_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
    ...cardCorners,
  },
  art: {
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: {
    flex: 1,
    minWidth: 0,
    paddingVertical: spacing[1],
  },
  detail: {
    flexDirection: 'row',
    // The dot stays on the first line when the words wrap.
    alignItems: 'baseline',
    gap: spacing[1],
  },
  dot: {
    width: DOT_SIZE,
    height: DOT_SIZE,
    borderRadius: DOT_SIZE / 2,
    flexShrink: 0,
  },
  shrink: {
    flexShrink: 1,
  },
});
