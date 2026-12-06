import { memo, useCallback, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { TextAction } from '../TextAction';
import { hapticLight } from '../../lib/haptics';
import { useTheme } from '../../providers/theme-provider';
import { cardCorners, spacing } from '../../theme/tokens';
import { PlaylistPreviewSquare } from './PlaylistPreviewSquare';

/** The tile's height and its art's side (#8387: 179x56 on a 402pt phone, art 56). */
export const QUICK_TILE_HEIGHT = 56;

export type PlaylistQuickTileProps = {
  title: string;
  /** "12 climbs": the only Discover card that says how many climbs, because it is yours. */
  countLabel: string;
  color?: string;
  icon?: string;
  boardType?: string;
  layoutId?: number | null;
  index?: number;
  onPress: () => void;
};

/** One quick tile: the art flush left, a one-line title and a muted count. */
export const PlaylistQuickTile = memo(function PlaylistQuickTile({
  title,
  countLabel,
  color,
  icon,
  boardType,
  layoutId,
  index = 0,
  onPress,
}: PlaylistQuickTileProps) {
  const { systemColors } = useTheme();
  const handlePress = useCallback(() => {
    hapticLight();
    onPress();
  }, [onPress]);
  return (
    <PressableSurface
      onPress={handlePress}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${countLabel}`}
      style={[styles.tile, { backgroundColor: systemColors.secondaryBackground }]}
    >
      <PlaylistPreviewSquare
        color={color}
        icon={icon}
        index={index}
        size={QUICK_TILE_HEIGHT}
        boardType={boardType}
        layoutId={layoutId}
        emptyCover="board"
        cornerRadius={0}
      />
      <View style={styles.text}>
        <Text variant="footnote" emphasized numberOfLines={1}>
          {title}
        </Text>
        <Text variant="caption1" tone="secondary" numberOfLines={1}>
          {countLabel}
        </Text>
      </View>
    </PressableSurface>
  );
});

export type DiscoverQuickGridTile = { key: string; element: ReactNode };

export type DiscoverQuickGridProps = {
  /** The tiles, already built: at most six, two to a row. */
  tiles: readonly DiscoverQuickGridTile[];
  /** Links under the grid ("3 more saved on other boards ›"), each a `TextAction`. */
  footer?: ReactNode;
};

/**
 * Discover's first block (#8387): what is yours, as a 2×3 grid of quick tiles,
 * with no header: like a music app's home, the grid speaks for itself.
 */
export function DiscoverQuickGrid({ tiles, footer }: DiscoverQuickGridProps) {
  const rows: DiscoverQuickGridTile[][] = [];
  for (let start = 0; start < tiles.length; start += 2) rows.push(tiles.slice(start, start + 2));
  return (
    <View style={styles.section} testID="discover-quick-grid">
      <View style={styles.grid}>
        {rows.map((row) => (
          <View key={row[0].key} style={styles.row}>
            {row.map((tile) => (
              <View key={tile.key} style={styles.cell}>
                {tile.element}
              </View>
            ))}
            {row.length === 1 ? <View style={styles.cell} /> : null}
          </View>
        ))}
      </View>
      {footer ? <View style={styles.footer}>{footer}</View> : null}
    </View>
  );
}

/** A link under the grid. */
export function DiscoverQuickGridLink({ label, onPress }: { label: string; onPress: () => void }) {
  return <TextAction label={label} onPress={onPress} chevron reach="down" />;
}

const styles = StyleSheet.create({
  section: { paddingTop: spacing[4], paddingBottom: spacing[6] },
  grid: { paddingHorizontal: spacing[4], gap: spacing[2] },
  row: { flexDirection: 'row', gap: spacing[3] },
  cell: { flex: 1, minWidth: 0 },
  tile: {
    minHeight: QUICK_TILE_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
    ...cardCorners,
  },
  text: { flex: 1, minWidth: 0, paddingHorizontal: spacing[2], gap: 1 },
  footer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: spacing[4],
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
  },
});
