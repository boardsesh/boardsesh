import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { PLAYLIST_MIX_IDENTITIES, playlistCoverColors, type PlaylistMixKind } from '@boardsesh/playlist-covers';
import { Text } from '../Text';
import { Icon } from '../Icon';
import { iosSystemColors } from '../../theme/ios-colors';
import { borderRadius } from '../../theme/tokens';
import { resolvePlaylistEmojiIcon } from './playlist-icon';

export type PlaylistCoverProps = {
  /**
   * The playlist's uuid (`smart:LIKED_CLIMBS` for a smart list). A grey or
   * missing colour takes a palette colour picked by it, so a playlist keeps its
   * colour from one visit to the next.
   */
  coverId: string;
  /** The colour the climber picked. Tamed here; never drawn as it is. */
  color?: string | null;
  /** The playlist's emoji. A Boardsesh mix shows its kind's emoji instead. */
  icon?: string | null;
  /** A Boardsesh mix: its kind's own colour and emoji, so climbers learn the lanes. */
  mixKind?: PlaylistMixKind | null;
  /** Edge length; the height when `width` is given. */
  size: number;
  /** A wide cover (the hero's band): this wide, `size` tall. Defaults to square. */
  width?: number;
  /** Overrides the corner radius (a quick tile's cover sits flush in its tile: 0). */
  cornerRadius?: number;
};

const GRADIENT_START = { x: 0, y: 0 };
const GRADIENT_END = { x: 1, y: 1 };

/**
 * A Discover playlist cover: the playlist's colour tamed in OKLCH
 * (`@boardsesh/playlist-covers`), falling diagonally to a deep shade of itself,
 * with its emoji in the middle. Never grey, and the same in light and dark mode:
 * a cover is artwork. `PlaylistCoverArt` draws it for a list with no graded climb.
 */
export const PlaylistCover = memo(function PlaylistCover({
  coverId,
  color,
  icon,
  mixKind,
  size,
  width,
  cornerRadius,
}: PlaylistCoverProps) {
  const { gradient } = useMemo(
    () => playlistCoverColors({ color, playlistId: coverId, mixKind }),
    [color, coverId, mixKind],
  );
  const emoji = mixKind ? PLAYLIST_MIX_IDENTITIES[mixKind].emoji : resolvePlaylistEmojiIcon(icon);
  const emojiSize = Math.round(size * 0.36);
  const frame = useMemo(
    () => ({
      width: width ?? size,
      height: size,
      borderRadius: cornerRadius ?? (size >= 80 ? borderRadius.xl : borderRadius.lg),
    }),
    [size, width, cornerRadius],
  );
  return (
    <View style={[styles.cover, frame]} accessible={false} importantForAccessibility="no-hide-descendants">
      <LinearGradient colors={gradient} start={GRADIENT_START} end={GRADIENT_END} style={StyleSheet.absoluteFill} />
      {emoji ? (
        <Text style={{ fontSize: emojiSize, lineHeight: Math.round(size * 0.5) }} allowFontScaling={false}>
          {emoji}
        </Text>
      ) : (
        <Icon name="tag" size={Math.round(size * 0.3)} color={iosSystemColors.white} maxFontSizeMultiplier={1} />
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  cover: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderCurve: 'continuous',
  },
});
