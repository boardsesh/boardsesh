import { memo, useCallback, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { TextAction } from '../TextAction';
import { hapticLight } from '../../lib/haptics';
import { useTheme } from '../../providers/theme-provider';
import { cardCorners, spacing } from '../../theme/tokens';
import { SHELF_SECTION_GAP } from '../ShelfHeader';
import type { PlaylistCoverRenderProps } from '../../lib/playlists/playlist-cover-board';
import { PlaylistCoverArt } from './PlaylistCoverArt';

/** The tile's height and its cover's side (#8387: 179x56 on a 402pt phone, cover 56). */
export const QUICK_TILE_HEIGHT = 56;

export type PlaylistQuickTileProps = PlaylistCoverRenderProps & {
  title: string;
  /** The cover's key: the playlist's uuid, or `smart:TYPE` for a smart list. */
  coverId: string;
  color?: string;
  icon?: string;
  onPress: () => void;
};

/**
 * One quick tile: the cover flush left (a 15pt colour spine and the list's first
 * climb, or the colour cover) and the title, up to two lines. No
 * count: these are the climber's own lists, and a column of "1 climb" lines was
 * noise (round 3).
 */
export const PlaylistQuickTile = memo(function PlaylistQuickTile({
  title,
  coverId,
  color,
  icon,
  onPress,
  ...coverRender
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
      accessibilityLabel={title}
      style={[styles.tile, { backgroundColor: systemColors.secondaryBackground }]}
    >
      <PlaylistCoverArt
        coverId={coverId}
        color={color}
        icon={icon}
        surface="tile56"
        cornerRadius={0}
        {...coverRender}
      />
      <View style={styles.text}>
        <Text variant="footnote" emphasized numberOfLines={2}>
          {title}
        </Text>
      </View>
    </PressableSurface>
  );
});

export type DiscoverQuickGridTile = { key: string; element: ReactNode };

export type DiscoverQuickGridProps = {
  /** The tiles, already built: at most six, two to a row. */
  tiles: readonly DiscoverQuickGridTile[];
  /** The link under the grid ("All your playlists ›"), a `TextAction`. */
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
