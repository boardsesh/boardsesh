import { memo, useEffect, useMemo, useState } from 'react';
import { StyleSheet } from 'react-native';
import { Image } from 'expo-image';
import { getBoardConfigForPlaylist } from '../../lib/playlists/board-details-for-playlist';
import { tryGetBackgroundPathsSync, ensureBackgroundsCached } from '../../lib/background-image-cache';
import { backgroundImageUri } from '../../lib/board-art-uri';
import { useAppColorScheme } from '../../providers/theme-provider';

type PlaylistBoardBackdropProps = {
  boardType: string;
  layoutId: number | null | undefined;
  /** Defaults to 12: a frosted backdrop behind an emoji. A cover drawing the board itself passes 0. */
  blurRadius?: number;
  /** Defaults to 0.35, washed out behind the colour tint. */
  opacity?: number;
  /**
   * Crops into the middle of the board, so its holds read as holds on a small
   * cover (1 draws the whole board).
   */
  zoom?: number;
};

/**
 * Blurred, dimmed board-image layer behind a playlist preview's colour tint —
 * the mobile take on web's frosted `BoardImageLayers` backdrop. Uses the same
 * bundled (no-network) background assets the play drawer loads, so it adds no
 * new assets or network calls. Renders nothing when the board can't resolve or
 * isn't bundled, letting the caller fall back to the plain colour tile (a
 * deliberate divergence from the play view's visible-broken policy: this is
 * decorative, so a clean colour fallback beats placeholder gaps).
 */
function PlaylistBoardBackdropImpl({
  boardType,
  layoutId,
  blurRadius = 12,
  opacity = 0.35,
  zoom = 1,
}: PlaylistBoardBackdropProps) {
  const config = useMemo(() => getBoardConfigForPlaylist(boardType, layoutId), [boardType, layoutId]);
  const colorScheme = useAppColorScheme();

  // This backdrop is blurred + dimmed to 35% opacity, so the 416px thumb
  // variant is plenty — and it keeps expo-image from resampling a ~1080px
  // source on the main thread. colorScheme picks up the MoonBoard `.dark.webp`
  // siblings (issue #3885 / PR #3961) so the tile doesn't show the light art's
  // near-black hold sheets behind the dark-mode colour tint.
  //
  // It draws `paths[0]`, the first layer of the stack. On a MoonBoard that is
  // the first hold set (2024: Hold Set D): the A-K / 1-18 label art used to come
  // first and left the stack in #6234, which suits a backdrop meant to read as a
  // board.
  const backdropConfig = useMemo(
    () => (config ? { ...config, variant: 'thumb' as const, colorScheme } : null),
    [config, colorScheme],
  );

  // Sync fast-path so production builds paint the backdrop on the first frame.
  const [path, setPath] = useState<string | null>(() => {
    if (!backdropConfig) {
      return null;
    }
    return tryGetBackgroundPathsSync(backdropConfig)?.paths[0] ?? null;
  });

  // Re-resolve when the board changes, and cover the dev path where assets are
  // served over Metro and must be materialized to disk first.
  useEffect(() => {
    if (!backdropConfig) {
      setPath(null);
      return;
    }
    const sync = tryGetBackgroundPathsSync(backdropConfig);
    if (sync?.paths[0]) {
      setPath(sync.paths[0]);
      return;
    }
    let cancelled = false;
    void ensureBackgroundsCached(backdropConfig).then((result) => {
      if (!cancelled) {
        setPath(result?.paths[0] ?? null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [backdropConfig]);

  const imageStyle = useMemo(() => {
    if (zoom === 1) {
      return [StyleSheet.absoluteFill, { opacity }];
    }
    const overflow = `${(-(zoom - 1) / 2) * 100}%` as const;
    const extent = `${zoom * 100}%` as const;
    return { position: 'absolute' as const, width: extent, height: extent, left: overflow, top: overflow, opacity };
  }, [zoom, opacity]);

  if (!config || !path) {
    return null;
  }

  return (
    <Image
      // The scheme matters: a bare path keeps the asset's %20 and finds no file
      // on a phone running an OTA update (see backgroundImageUri).
      source={{ uri: backgroundImageUri(path) }}
      style={imageStyle}
      contentFit="cover"
      blurRadius={blurRadius}
      // The source is a bundled file we already have on disk; see the
      // LayeredClimbImage note for why the expo-image disk copy is skipped.
      cachePolicy="memory"
      transition={0}
      // Decorative backdrop from a small thumb source — no main-thread resize.
      allowDownscaling={false}
    />
  );
}

// The default 0.35 opacity washes out the board so the colour tint + emoji stay
// legible (expo-image has no grayscale filter; low opacity approximates web's
// desaturation).

export const PlaylistBoardBackdrop = memo(PlaylistBoardBackdropImpl);
