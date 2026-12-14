import { createContext, memo, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { TextAction } from '../TextAction';
import { hapticLight } from '../../lib/haptics';
import { useTheme } from '../../providers/theme-provider';
import { cardCorners, spacing } from '../../theme/tokens';
import { textStyles as fallbackTextStyles } from '../../theme/typography';
import { SHELF_SECTION_GAP } from '../ShelfHeader';
import type { PlaylistCoverRenderProps } from '../../lib/playlists/playlist-cover-board';
import { usePlaylistCoverGrade, type PlaylistCoverGradeProps } from '../../lib/playlists/playlist-cover-grade';
import { gradeCoverAccessibilityLabel, PlaylistCoverArt } from './PlaylistCoverArt';
import {
  QUICK_TILE_HEIGHT,
  quickGridColumns,
  quickTileTitleMaxScale,
  quickTileTitleWidth,
} from './discover-quick-grid-layout';

export { QUICK_TILE_HEIGHT };

/** How wide a tile's title can draw, from the grid it sits in; 0 outside one. */
const QuickTileTitleWidth = createContext(0);

export type PlaylistQuickTileProps = PlaylistCoverRenderProps &
  PlaylistCoverGradeProps & {
    title: string;
    /** The cover's key: the playlist's uuid, or `smart:TYPE` for a smart list. */
    coverId: string;
    color?: string;
    icon?: string;
    onPress: () => void;
  };

/**
 * One quick tile: the cover flush left (the list's grades on its grade colours,
 * or the colour cover with its emoji) and the title, up to two lines. No
 * count: these are the climber's own lists, and a column of "1 climb" lines was
 * noise (round 3). The title stops growing where its longest word would fill
 * the line, so no word breaks mid-word at the accessibility sizes. Nothing else
 * on the tile says the grades, so its label reads them after the title.
 */
export const PlaylistQuickTile = memo(function PlaylistQuickTile({
  title,
  coverId,
  color,
  icon,
  onPress,
  ...cover
}: PlaylistQuickTileProps) {
  const { t } = useTranslation('playlists');
  const { systemColors, textStyles } = useTheme();
  const grade = usePlaylistCoverGrade(cover);
  const accessibilityLabel = grade ? `${title}, ${gradeCoverAccessibilityLabel(grade, t)}` : title;
  const titleWidth = useContext(QuickTileTitleWidth);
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
    >
      <PlaylistCoverArt coverId={coverId} color={color} icon={icon} surface="tile56" cornerRadius={0} {...cover} />
      <View style={styles.text}>
        <Text variant="footnote" emphasized numberOfLines={2} maxFontSizeMultiplier={titleMaxScale}>
          {title}
        </Text>
      </View>
    </PressableSurface>
  );
});

export type DiscoverQuickGridTile = { key: string; element: ReactNode };

export type DiscoverQuickGridProps = {
  /** The tiles, already built: at most six, two to a row (one from AX1 up). */
  tiles: readonly DiscoverQuickGridTile[];
  /** The link under the grid ("All your playlists ›"), a `TextAction`. */
  footer?: ReactNode;
};

/**
 * Discover's first block (#8387): what is yours, as a 2×3 grid of quick tiles,
 * with no header: like a music app's home, the grid speaks for itself. From AX1
 * up it is one column, so a title keeps whole words on a line.
 */
export function DiscoverQuickGrid({ tiles, footer }: DiscoverQuickGridProps) {
  const { fontScale, width: windowWidth } = useWindowDimensions();
  // The window until the grid has laid out: the same on a phone, and a pane on
  // iPad is only narrower for the one frame before this measures it.
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null);
  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const width = Math.round(event.nativeEvent.layout.width);
    setMeasuredWidth((current) => (current === width ? current : width));
  }, []);
  const columns = quickGridColumns(fontScale);
  const titleWidth = quickTileTitleWidth(measuredWidth ?? windowWidth, columns);
  const rows: DiscoverQuickGridTile[][] = [];
  for (let start = 0; start < tiles.length; start += columns) {
    rows.push(tiles.slice(start, start + columns));
  }
  return (
    <View style={styles.section} testID="discover-quick-grid" onLayout={handleLayout}>
      <QuickTileTitleWidth.Provider value={titleWidth}>
        <View style={styles.grid}>
          {rows.map((row) => (
            <View key={row[0].key} style={styles.row} testID="discover-quick-grid-row">
              {row.map((tile) => (
                <View key={tile.key} style={styles.cell}>
                  {tile.element}
                </View>
              ))}
              {row.length < columns ? <View style={styles.cell} /> : null}
            </View>
          ))}
        </View>
      </QuickTileTitleWidth.Provider>
      {footer ? <View style={styles.footer}>{footer}</View> : null}
    </View>
  );
}

/** A link under the grid. */
export function DiscoverQuickGridLink({ label, onPress }: { label: string; onPress: () => void }) {
  return <TextAction label={label} onPress={onPress} chevron reach="down" />;
}

const styles = StyleSheet.create({
  // The capsule row above sits 16pt off; the next block starts one shelf gap below.
  section: { paddingTop: spacing[4], paddingBottom: SHELF_SECTION_GAP },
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
  footer: {
    flexDirection: 'row',
    paddingHorizontal: spacing[4],
    paddingTop: spacing[1],
  },
});
