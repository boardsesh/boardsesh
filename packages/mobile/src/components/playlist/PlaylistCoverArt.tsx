import { memo, useCallback, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  COVER_SURFACES,
  PLAYLIST_MIX_IDENTITIES,
  playlistCoverColors,
  type PlaylistMixKind,
} from '@boardsesh/playlist-covers';
import { ClimbListThumbnail } from '../ClimbListThumbnail';
import { LIST_RENDER_WIDTH_FLOOR } from '../climb-list-thumbnail-metrics';
import { Text } from '../Text';
import { borderRadius } from '../../theme/tokens';
import { useCoverBoardReady, useCoverBoardsReady } from '../../lib/playlists/cover-board-ready';
import {
  playlistCoverRenderFromProps,
  type PlaylistCoverRender,
  type PlaylistCoverRenderProps,
} from '../../lib/playlists/playlist-cover-board';
import { coverRenderBox } from './playlist-cover-layout';
import { PlaylistCover } from './PlaylistCover';
import { resolvePlaylistEmojiIcon } from './playlist-icon';

/** The surfaces a spine cover is drawn at: 160 and 104 cards, the 56 quick tile, the playlist screen's 240. */
export type PlaylistCoverArtSurface = 'card160' | 'card104' | 'tile56' | 'detail';

export type PlaylistCoverArtProps = PlaylistCoverRenderProps & {
  /** The playlist's uuid (`smart:TYPE` for a smart list): a grey colour takes a palette colour picked by it. */
  coverId: string;
  /** The colour the climber picked. Tamed; never drawn as it is. */
  color?: string | null;
  /** The playlist's emoji, on the spine. A Boardsesh mix shows its kind's instead. */
  icon?: string | null;
  /** A Boardsesh mix: its kind's own colour and emoji. */
  mixKind?: PlaylistMixKind | null;
  surface: PlaylistCoverArtSurface;
  /** Overrides the corner radius (a quick tile's cover sits flush in its tile: 0). */
  cornerRadius?: number;
  /**
   * The cover climb is still loading: draw the spine and the empty ground, so
   * the cover keeps its shape when the climb lands instead of swapping from the
   * colour cover.
   */
  pending?: boolean;
  /**
   * The climb's render failed. Given, the caller owns the failure and moves on
   * to another climb; without it, the cover draws its colour until another
   * climb comes.
   */
  onRenderError?: (climbUuid: string) => void;
};

/**
 * A playlist cover, direction B: a spine in the playlist's tamed colour with its
 * emoji, beside one climb from the list drawn on its board. Like a row of book
 * spines, every cover keeps the climber's colour and shows a different climb.
 *
 * One climb per cover, drawn by `ClimbListThumbnail` at the climb list's render
 * width, so a climb seen in the list paints here from cache. Nothing is drawn
 * over the render. The render's box keeps the board's own shape; the ground
 * colour fills what is left, and covers the render until its holds paint, so a
 * cover never flashes grey.
 *
 * The colour cover (`PlaylistCover`) stands in when there is no climb to draw:
 * no cover climb, a spray wall not on the phone, or a render that failed.
 * Same in light and dark mode: a cover is artwork.
 */
export const PlaylistCoverArt = memo(function PlaylistCoverArt({
  coverId,
  color,
  icon,
  mixKind,
  surface,
  cornerRadius,
  pending = false,
  onRenderError,
  ...coverProps
}: PlaylistCoverArtProps) {
  const { size, spine, spineEmoji } = COVER_SURFACES[surface];
  const { coverClimbUuid, coverFrames, coverBoardName, coverLayoutId, coverSizeId, coverSetIds } = coverProps;
  const render = useMemo(
    () =>
      playlistCoverRenderFromProps({
        coverClimbUuid,
        coverFrames,
        coverBoardName,
        coverLayoutId,
        coverSizeId,
        coverSetIds,
      }),
    [coverClimbUuid, coverFrames, coverBoardName, coverLayoutId, coverSizeId, coverSetIds],
  );
  const boardReady = useCoverBoardReady(coverBoardName, coverLayoutId, coverSizeId, coverSetIds);
  // A render that failed falls back to the colour for that climb only: a
  // refetched page with another cover climb tries again.
  const [failedClimbUuid, setFailedClimbUuid] = useState<string | null>(null);
  const handleArtError = useCallback(() => {
    if (onRenderError) {
      if (coverClimbUuid) {
        onRenderError(coverClimbUuid);
      }
    } else {
      setFailedClimbUuid(coverClimbUuid ?? null);
    }
  }, [coverClimbUuid, onRenderError]);

  const colors = useMemo(() => playlistCoverColors({ color, playlistId: coverId, mixKind }), [color, coverId, mixKind]);
  const spineWidth = spine ?? 0;
  // Only once the board is ready: a spray wall's shape is unknown until it
  // registers (the aspect falls back to a phone photo's), and a reset can change it.
  const box = useMemo(
    () => (render && boardReady ? coverRenderBox(render, size - spineWidth, size) : null),
    [render, boardReady, size, spineWidth],
  );
  const frame = useMemo(
    () => ({
      width: size,
      height: size,
      borderRadius: cornerRadius ?? (size >= 80 ? borderRadius.xl : borderRadius.lg),
    }),
    [size, cornerRadius],
  );

  const resolveEmoji = () => {
    if (spineEmoji) {
      if (mixKind) {
        return PLAYLIST_MIX_IDENTITIES[mixKind].emoji;
      }
      return resolvePlaylistEmojiIcon(icon);
    }
    return null;
  };
  const emoji = resolveEmoji();
  const spineNode =
    spine == null ? null : (
      <View style={[styles.spine, { width: spine, backgroundColor: colors.spine }]}>
        {emoji && spineEmoji ? (
          <Text style={{ fontSize: spineEmoji, lineHeight: Math.round(spineEmoji * 1.25) }} allowFontScaling={false}>
            {emoji}
          </Text>
        ) : null}
      </View>
    );

  if (!render && pending && spineNode) {
    return (
      <View style={[styles.cover, frame]} accessible={false} importantForAccessibility="no-hide-descendants">
        {spineNode}
        <View style={[styles.ground, { backgroundColor: colors.ground }]} />
      </View>
    );
  }

  if (!render || !box || failedClimbUuid === render.climbUuid || !spineNode) {
    return (
      <PlaylistCover
        coverId={coverId}
        color={color}
        icon={icon}
        mixKind={mixKind}
        size={size}
        cornerRadius={cornerRadius}
      />
    );
  }

  return (
    <View style={[styles.cover, frame]} accessible={false} importantForAccessibility="no-hide-descendants">
      {spineNode}
      <View style={[styles.ground, { backgroundColor: colors.ground }]}>
        <CoverClimbRender render={render} box={box} ground={colors.ground} onArtError={handleArtError} />
      </View>
    </View>
  );
});

type CoverClimbRenderProps = {
  render: PlaylistCoverRender;
  box: { width: number; height: number };
  ground: string;
  onArtError: (error: unknown) => void;
};

/** One climb, flush, on the cover's ground. */
function CoverClimbRender({ render, box, ground, onArtError }: CoverClimbRenderProps) {
  return (
    <ClimbListThumbnail
      climbUuid={render.climbUuid}
      frames={render.frames}
      boardName={render.boardName}
      layoutId={render.layoutId}
      sizeId={render.sizeId}
      setIds={render.setIds}
      size={box}
      cornerRadius={0}
      placeholderColor={ground}
      renderWidth={LIST_RENDER_WIDTH_FLOOR}
      loadSprayWall={false}
      onArtError={onArtError}
    />
  );
}

export type PlaylistCoverTriptychProps = {
  /** The list's first climbs, resolved to their boards; the first three draw. */
  renders: readonly PlaylistCoverRender[];
  /** Each slot's room. The render inside keeps its board's shape. */
  slotWidth: number;
  slotHeight: number;
  gap: number;
  /** Behind each render until its holds paint. */
  ground: string;
  /** Drawn instead when no climb is left to draw. */
  fallback: ReactNode;
};

/**
 * The hero's art: the list's first three climbs, three renders side by side,
 * one climb each. A climb whose board is not on the phone (a spray wall) or
 * whose render failed drops out, and the rest close up; with none left, the
 * `fallback` draws.
 */
export const PlaylistCoverTriptych = memo(function PlaylistCoverTriptych({
  renders,
  slotWidth,
  slotHeight,
  gap,
  ground,
  fallback,
}: PlaylistCoverTriptychProps) {
  const firstThree = useMemo(() => renders.slice(0, 3), [renders]);
  const ready = useCoverBoardsReady(firstThree);
  const [failedClimbUuids, setFailedClimbUuids] = useState<readonly string[]>([]);
  const handleRenderError = useCallback(
    (climbUuid: string) =>
      setFailedClimbUuids((failed) => (failed.includes(climbUuid) ? failed : [...failed, climbUuid])),
    [],
  );
  const drawn = firstThree.filter(
    (render, index) => ready[index] === '1' && !failedClimbUuids.includes(render.climbUuid),
  );
  if (drawn.length === 0) {
    return <>{fallback}</>;
  }
  return (
    <View style={[styles.triptych, { gap }]} accessible={false} importantForAccessibility="no-hide-descendants">
      {drawn.map((render) => (
        <TriptychSlot
          key={render.climbUuid}
          render={render}
          slotWidth={slotWidth}
          slotHeight={slotHeight}
          ground={ground}
          onRenderError={handleRenderError}
        />
      ))}
    </View>
  );
});

const TriptychSlot = memo(function TriptychSlot({
  render,
  slotWidth,
  slotHeight,
  ground,
  onRenderError,
}: {
  render: PlaylistCoverRender;
  slotWidth: number;
  slotHeight: number;
  ground: string;
  onRenderError: (climbUuid: string) => void;
}) {
  const box = useMemo(() => coverRenderBox(render, slotWidth, slotHeight), [render, slotWidth, slotHeight]);
  const handleArtError = useCallback(() => onRenderError(render.climbUuid), [onRenderError, render.climbUuid]);
  if (!box) {
    return null;
  }
  return (
    <View style={[styles.slot, { width: slotWidth, height: slotHeight }]}>
      <ClimbListThumbnail
        climbUuid={render.climbUuid}
        frames={render.frames}
        boardName={render.boardName}
        layoutId={render.layoutId}
        sizeId={render.sizeId}
        setIds={render.setIds}
        size={box}
        cornerRadius={borderRadius.md}
        placeholderColor={ground}
        renderWidth={LIST_RENDER_WIDTH_FLOOR}
        loadSprayWall={false}
        onArtError={handleArtError}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  cover: {
    flexDirection: 'row',
    overflow: 'hidden',
    borderCurve: 'continuous',
  },
  spine: { alignItems: 'center', paddingTop: 8 },
  ground: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  triptych: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  slot: { alignItems: 'center', justifyContent: 'center' },
});
