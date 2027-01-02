import { createContext, memo, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import {
  StyleSheet,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { PressableSurface } from './PressableSurface';
import { Text } from './Text';
import { hapticLight } from '../lib/haptics';
import { useTheme } from '../providers/theme-provider';
import { cardCorners, spacing } from '../theme/tokens';
import { textStyles as fallbackTextStyles } from '../theme/typography';
import {
  QUICK_TILE_HEIGHT,
  quickGridColumns,
  quickTileTitleMaxScale,
  quickTileTitleWidth,
} from './playlist/discover-quick-grid-layout';

export { QUICK_TILE_HEIGHT };

/** How wide a tile's title can draw, from the grid it sits in; 0 outside one. */
const QuickTileTitleWidth = createContext(0);

/** For a tile with a look of its own in the same grid, so its title stops growing where the others do. */
export const useQuickTileTitleWidth = () => useContext(QuickTileTitleWidth);

export type QuickTileProps = {
  /** The art flush left, 56pt square. */
  art: ReactNode;
  title: string;
  /** A line under the title, never cut: a grade. */
  detail?: string | null;
  /** A status on the `detail` line, after it. */
  mark?: ReactNode;
  accessibilityLabel: string;
  onPress: () => void;
  testID?: string;
};

/**
 * One quick tile, on Discover and Home: art flush left and the title beside it.
 * The title stops growing where its longest word would fill the line, so no
 * word breaks mid-word at the accessibility sizes.
 */
export const QuickTile = memo(function QuickTile({
  art,
  title,
  detail,
  mark,
  accessibilityLabel,
  onPress,
  testID,
}: QuickTileProps) {
  const { systemColors, textStyles } = useTheme();
  const titleWidth = useQuickTileTitleWidth();
  const baseFontSize = textStyles.footnote.fontSize ?? fallbackTextStyles.footnote.fontSize ?? 0;
  const titleMaxScale = useMemo(
    () => quickTileTitleMaxScale(title, titleWidth, baseFontSize),
    [title, titleWidth, baseFontSize],
  );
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
      style={[styles.tile, { backgroundColor: systemColors.secondaryBackground }]}
      testID={testID}
    >
      {art}
      <View style={styles.text}>
        <Text variant="footnote" emphasized numberOfLines={2} maxFontSizeMultiplier={titleMaxScale}>
          {title}
        </Text>
        {detail || mark ? (
          <View style={styles.detailLine}>
            {detail ? (
              <Text variant="footnote" color={systemColors.secondaryLabel}>
                {detail}
              </Text>
            ) : null}
            {mark}
          </View>
        ) : null}
      </View>
    </PressableSurface>
  );
});

/** A grey box in the place of a tile that is on its way, so the ones around it stay where they are. */
export const QuickTilePlaceholder = memo(function QuickTilePlaceholder({ testID }: { testID?: string }) {
  const { systemColors } = useTheme();
  const boxStyle = useMemo(
    () => [styles.tile, { backgroundColor: systemColors.secondaryBackground }],
    [systemColors.secondaryBackground],
  );
  return (
    <View
      style={boxStyle}
      testID={testID}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );
});

export type QuickTileGridTile = { key: string; element: ReactNode };

export type QuickTileGridProps = {
  /** The tiles, already built: two to a row, one from AX1 up. */
  tiles: readonly QuickTileGridTile[];
  /** Drawn under the grid, inside its own box. */
  footer?: ReactNode;
  /** One tile alone in the last row is as wide as the grid, so the grid has no hole. */
  fillsLastRow?: boolean;
  style?: StyleProp<ViewStyle>;
  testID: string;
  rowTestID: string;
  /** The text size the columns follow. The system's, unless a story says otherwise. */
  fontScale?: number;
};

/** Rows of quick tiles. It insets itself, so give it the full width of its column. */
export function QuickTileGrid({
  tiles,
  footer,
  fillsLastRow = false,
  style,
  testID,
  rowTestID,
  fontScale,
}: QuickTileGridProps) {
  const window = useWindowDimensions();
  // The window until the grid has laid out: the same on a phone, and a pane on
  // iPad is only narrower for the one frame before this measures it.
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null);
  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const width = Math.round(event.nativeEvent.layout.width);
    setMeasuredWidth((current) => (current === width ? current : width));
  }, []);
  const columns = quickGridColumns(fontScale ?? window.fontScale);
  const titleWidth = quickTileTitleWidth(measuredWidth ?? window.width, columns);
  const rows: QuickTileGridTile[][] = [];
  for (let start = 0; start < tiles.length; start += columns) {
    rows.push(tiles.slice(start, start + columns));
  }
  return (
    <View style={style} testID={testID} onLayout={handleLayout}>
      <QuickTileTitleWidth.Provider value={titleWidth}>
        <View style={styles.grid}>
          {rows.map((row) => (
            <View key={row[0].key} style={styles.row} testID={rowTestID}>
              {row.map((tile) => (
                <View key={tile.key} style={styles.cell}>
                  {tile.element}
                </View>
              ))}
              {row.length < columns && !fillsLastRow ? <View style={styles.cell} /> : null}
            </View>
          ))}
        </View>
      </QuickTileTitleWidth.Provider>
      {footer}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { paddingHorizontal: spacing[4], gap: spacing[2] },
  row: { flexDirection: 'row', gap: spacing[2] },
  cell: { flex: 1, minWidth: 0 },
  tile: {
    minHeight: QUICK_TILE_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
    ...cardCorners,
  },
  text: { flex: 1, minWidth: 0, paddingHorizontal: spacing[2] },
  detailLine: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
});
