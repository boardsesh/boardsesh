import { memo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { TextAction } from '../TextAction';
import { QUICK_TILE_HEIGHT, QuickTile, QuickTileGrid, type QuickTileGridTile } from '../QuickTile';
import { spacing } from '../../theme/tokens';
import { SHELF_SECTION_GAP } from '../ShelfHeader';
import type { PlaylistCoverRenderProps } from '../../lib/playlists/playlist-cover-board';
import { usePlaylistCoverGrade, type PlaylistCoverGradeProps } from '../../lib/playlists/playlist-cover-grade';
import { gradeCoverAccessibilityLabel, PlaylistCoverArt } from './PlaylistCoverArt';

export { QUICK_TILE_HEIGHT };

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
  const grade = usePlaylistCoverGrade(cover);
  const accessibilityLabel = grade ? `${title}, ${gradeCoverAccessibilityLabel(grade, t)}` : title;
  return (
    <QuickTile
      art={
        <PlaylistCoverArt coverId={coverId} color={color} icon={icon} surface="tile56" cornerRadius={0} {...cover} />
      }
      title={title}
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
    />
  );
});

export type DiscoverQuickGridTile = QuickTileGridTile;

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
  return (
    <QuickTileGrid
      tiles={tiles}
      style={styles.section}
      testID="discover-quick-grid"
      rowTestID="discover-quick-grid-row"
      footer={footer ? <View style={styles.footer}>{footer}</View> : null}
    />
  );
}

/** A link under the grid. */
export function DiscoverQuickGridLink({ label, onPress }: { label: string; onPress: () => void }) {
  return <TextAction label={label} onPress={onPress} chevron reach="down" />;
}

const styles = StyleSheet.create({
  // The capsule row above sits 16pt off; the next block starts one shelf gap below.
  section: { paddingTop: spacing[4], paddingBottom: SHELF_SECTION_GAP },
  footer: {
    flexDirection: 'row',
    paddingHorizontal: spacing[4],
    paddingTop: spacing[1],
  },
});
