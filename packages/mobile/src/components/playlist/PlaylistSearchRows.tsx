import { memo, useCallback, useMemo, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { readableTextColor } from '@boardsesh/board-constants/readable-text-color';
import type { DiscoverablePlaylist, PlaylistCreator } from '@boardsesh/graphql/operations/playlists';
import { Avatar } from '../Avatar';
import { BoardThumbnail } from '../boards/BoardThumbnail';
import { Icon } from '../Icon';
import { hidesNavigationChevron, NavigationChevron } from '../NavigationChevron';
import { PressableSurface } from '../PressableSurface';
import { StatusPill } from '../StatusPill';
import { Text } from '../Text';
import { PlaylistPreviewSquare } from './PlaylistPreviewSquare';
import type { BoardArtReadiness } from '../../lib/board-render/ready-board-art';
import type { BrowseBoard, BrowseTile, GeneratedMixKind } from '../../lib/discover/playlist-browse';
import type { BoardBrandMatch, MixCover } from '../../lib/discover/playlist-search';
import type { StoredPlaylistSearchRecent } from '../../settings/types';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';

/** Every row's art: a playlist cover, a circle or a glyph, 44pt square. */
export const SEARCH_ROW_ART = 44;
const TOP_CARD_ART = 84;
const CLIMBER_CIRCLE = 64;
const TILE_HEIGHT = 96;
const TILE_BOARD_ART = 56;
/** How far the corner drawing reaches above the tile's padding, so a long title wraps above it. */
const TILE_ART_REACH = TILE_BOARD_ART - spacing[3];
const GUTTER = spacing[4];

/** A board drawing painted or failed, for a capture that waits on it. Keyed by tile or card. */
export type SearchArtReadiness = (key: string, readiness: BoardArtReadiness) => void;

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** A Boardsesh list's kind, translated: "Crowd Favorites". */
export function mixKindTitle(kind: GeneratedMixKind, t: Translate): string {
  switch (kind) {
    case 'crowd-favorites':
      return t('library.smart.crowdFavorites.title');
    case 'hidden-gems':
      return t('library.smart.hiddenGems.title');
    case 'fresh':
      return t('library.smart.freshMix.title');
  }
}

// --- One row ---------------------------------------------------------------

type SearchResultRowProps = {
  art: ReactNode;
  title: string;
  subtitle?: string | null;
  trailing?: ReactNode;
  /** 64 for results, 52 for recents. */
  minHeight?: number;
  onPress: () => void;
  accessibilityLabel: string;
  accessibilityHint?: string;
};

/**
 * A result: art, a one-line title, at most one muted line, then a trailing
 * slot (a grade band, a chevron). A long title gives way before the trailing
 * pill, so a V-grade is never cut.
 */
const SearchResultRow = memo(function SearchResultRow({
  art,
  title,
  subtitle,
  trailing,
  minHeight = 64,
  onPress,
  accessibilityLabel,
  accessibilityHint,
}: SearchResultRowProps) {
  const rowStyle = useMemo(() => [styles.row, { minHeight }], [minHeight]);
  return (
    <PressableSurface
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      style={rowStyle}
    >
      <View style={styles.rowArt} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {art}
      </View>
      <View style={styles.rowText}>
        <Text variant="body" numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="subheadline" tone="secondary" numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {trailing ? <View style={styles.rowTrailing}>{trailing}</View> : null}
    </PressableSurface>
  );
});

// --- Playlists -------------------------------------------------------------

type PlaylistResultRowProps = {
  playlist: DiscoverablePlaylist;
  /** "Tension 2 Mirror" off the climber's layout; null on it. */
  boardLabel: string | null;
  /** "V3–V5", or null when nothing in it has a grade. */
  gradeLabel: string | null;
  index: number;
  onOpenPlaylist: (playlist: DiscoverablePlaylist) => void;
};

/** A climber's playlist: its cover, its name, who made it (and on which board, off yours), its grade band. */
export const PlaylistResultRow = memo(function PlaylistResultRow({
  playlist,
  boardLabel,
  gradeLabel,
  index,
  onOpenPlaylist,
}: PlaylistResultRowProps) {
  const { t } = useTranslation('playlists');
  const { name, creatorName, color, icon } = playlist;
  const subtitle = boardLabel ? t('library.search.otherBoardMeta', { board: boardLabel, creatorName }) : creatorName;
  const handlePress = useCallback(() => onOpenPlaylist(playlist), [onOpenPlaylist, playlist]);
  const art = useMemo(
    () => <PlaylistPreviewSquare color={color} icon={icon} index={index} size={SEARCH_ROW_ART} />,
    [color, icon, index],
  );
  const pill = useMemo(() => (gradeLabel ? <StatusPill label={gradeLabel} /> : null), [gradeLabel]);
  return (
    <SearchResultRow
      art={art}
      title={name}
      subtitle={subtitle}
      trailing={pill}
      onPress={handlePress}
      accessibilityLabel={[name, subtitle, gradeLabel].filter(Boolean).join(', ')}
    />
  );
});

type MixResultRowProps = {
  playlist: DiscoverablePlaylist;
  mixKind: GeneratedMixKind | null;
  /** The rest of its name: "Kilter Board Original 12 x 12 @ 40°". */
  detail: string | null;
  index: number;
  onOpenPlaylist: (playlist: DiscoverablePlaylist) => void;
};

/** A Boardsesh list under its board: the kind as the title, the size and angle under it. */
export const MixResultRow = memo(function MixResultRow({
  playlist,
  mixKind,
  detail,
  index,
  onOpenPlaylist,
}: MixResultRowProps) {
  const { t } = useTranslation('playlists');
  const { color, icon } = playlist;
  const title = mixKind ? mixKindTitle(mixKind, t) : playlist.name;
  const handlePress = useCallback(() => onOpenPlaylist(playlist), [onOpenPlaylist, playlist]);
  const art = useMemo(
    () => <PlaylistPreviewSquare color={color} icon={icon} index={index} size={SEARCH_ROW_ART} />,
    [color, icon, index],
  );
  return (
    <SearchResultRow
      art={art}
      title={title}
      subtitle={detail}
      onPress={handlePress}
      accessibilityLabel={[title, detail].filter(Boolean).join(', ')}
    />
  );
});

/** Three Boardsesh covers stacked like records: the front one whole, two narrower edges behind it. */
const StackedMixArt = memo(function StackedMixArt({ covers }: { covers: readonly MixCover[] }) {
  const layers = covers.slice(0, 3).map((cover, layer) => {
    const edge = SEARCH_ROW_ART - 6 - layer * 6;
    return (
      <View key={cover.key} style={[styles.stackLayer, { left: (SEARCH_ROW_ART - edge) / 2, top: 6 - layer * 3 }]}>
        <PlaylistPreviewSquare
          color={cover.color ?? undefined}
          icon={layer === 0 ? (cover.icon ?? undefined) : undefined}
          index={layer}
          size={edge}
        />
      </View>
    );
  });
  // The front cover draws last, on top.
  return <View style={styles.stack}>{layers.reverse()}</View>;
});

type MixesFoldRowProps = {
  count: number;
  covers: readonly MixCover[];
  onPress: () => void;
};

/** Every Boardsesh list for the query folded into one row: "Boardsesh mixes", "20 lists" ›. */
export const MixesFoldRow = memo(function MixesFoldRow({ count, covers, onPress }: MixesFoldRowProps) {
  const { t } = useTranslation('playlists');
  const { variant } = useTheme();
  const title = t('library.search.mixesTitle');
  const subtitle = t('library.search.mixesCount', { count });
  const art = useMemo(() => <StackedMixArt covers={covers} />, [covers]);
  return (
    <SearchResultRow
      art={art}
      title={title}
      subtitle={subtitle}
      trailing={hidesNavigationChevron(variant) ? undefined : <NavigationChevron size={14} />}
      onPress={onPress}
      accessibilityLabel={`${title}, ${subtitle}`}
    />
  );
});

// --- Climbers --------------------------------------------------------------

type ClimberResultRowProps = {
  creator: PlaylistCreator;
  onOpenCreator: (creator: PlaylistCreator) => void;
};

/** A climber under the Climbers chip: "Sam", "3 playlists". Opens their profile. */
export const ClimberResultRow = memo(function ClimberResultRow({ creator, onOpenCreator }: ClimberResultRowProps) {
  const { t } = useTranslation('playlists');
  const { displayName, avatarUrl, playlistCount } = creator;
  const countLabel = t('library.search.creatorPlaylists', { count: playlistCount });
  const handlePress = useCallback(() => onOpenCreator(creator), [onOpenCreator, creator]);
  const art = useMemo(
    () => <Avatar uri={avatarUrl ?? undefined} name={displayName} size={SEARCH_ROW_ART} />,
    [avatarUrl, displayName],
  );
  return (
    <SearchResultRow
      art={art}
      title={displayName}
      subtitle={countLabel}
      onPress={handlePress}
      accessibilityLabel={`${displayName}, ${countLabel}`}
      accessibilityHint={t('library.search.creatorHint')}
    />
  );
});

const ClimberCircle = memo(function ClimberCircle({
  creator,
  onOpenCreator,
}: {
  creator: PlaylistCreator;
  onOpenCreator: (creator: PlaylistCreator) => void;
}) {
  const { t } = useTranslation('playlists');
  const handlePress = useCallback(() => onOpenCreator(creator), [onOpenCreator, creator]);
  return (
    <PressableSurface
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityLabel={creator.displayName}
      accessibilityHint={t('library.search.creatorHint')}
      style={styles.circle}
    >
      <Avatar uri={creator.avatarUrl ?? undefined} name={creator.displayName} size={CLIMBER_CIRCLE} />
      <Text variant="footnote" numberOfLines={1} style={styles.circleName}>
        {creator.displayName}
      </Text>
    </PressableSurface>
  );
});

/** The Climbers section under "All": a row of circles, at most six. */
export const ClimberStrip = memo(function ClimberStrip({
  creators,
  onOpenCreator,
}: {
  creators: readonly PlaylistCreator[];
  onOpenCreator: (creator: PlaylistCreator) => void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.circles}
    >
      {creators.map((creator) => (
        <ClimberCircle key={creator.userId} creator={creator} onOpenCreator={onOpenCreator} />
      ))}
    </ScrollView>
  );
});

// --- Top result ------------------------------------------------------------

type TopResultCardProps = {
  art: ReactNode;
  title: string;
  subtitle: string;
  onPress: () => void;
  accessibilityHint?: string;
};

/** The one best match, as a card: 84pt art, the name in title 2 (two lines at most), what it is under it. */
const TopResultCard = memo(function TopResultCard({
  art,
  title,
  subtitle,
  onPress,
  accessibilityHint,
}: TopResultCardProps) {
  const { systemColors } = useTheme();
  const cardStyle = useMemo(
    () => [styles.topCard, { backgroundColor: systemColors.secondaryBackground }],
    [systemColors.secondaryBackground],
  );
  return (
    <View style={styles.cardGutter}>
      <PressableSurface
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${subtitle}`}
        accessibilityHint={accessibilityHint}
        style={cardStyle}
      >
        <View style={styles.topCardArt} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {art}
        </View>
        <View style={styles.topCardText}>
          <Text variant="title2" numberOfLines={2}>
            {title}
          </Text>
          <Text variant="subheadline" tone="secondary" numberOfLines={1}>
            {subtitle}
          </Text>
        </View>
      </PressableSurface>
    </View>
  );
});

type TopPlaylistResultProps = {
  playlist: DiscoverablePlaylist;
  /** Set for a Boardsesh list: the card names its kind. */
  mixKind: GeneratedMixKind | null;
  /** The board, named on a Boardsesh list's card. */
  boardLabel: string;
  onOpenPlaylist: (playlist: DiscoverablePlaylist) => void;
};

/** A playlist as the top result: "Crimpy Warmups", "Playlist · CrimpLord". A Boardsesh list names its kind and board. */
export const TopPlaylistResult = memo(function TopPlaylistResult({
  playlist,
  mixKind,
  boardLabel,
  onOpenPlaylist,
}: TopPlaylistResultProps) {
  const { t } = useTranslation('playlists');
  const { color, icon } = playlist;
  const generated = playlist.isGeneratedRecommendation;
  const title = generated && mixKind ? mixKindTitle(mixKind, t) : playlist.name;
  const subtitle = generated
    ? t('library.search.mixMeta', { board: boardLabel })
    : t('library.search.playlistMeta', { creatorName: playlist.creatorName });
  const handlePress = useCallback(() => onOpenPlaylist(playlist), [onOpenPlaylist, playlist]);
  const art = useMemo(() => <PlaylistPreviewSquare color={color} icon={icon} size={TOP_CARD_ART} />, [color, icon]);
  return <TopResultCard art={art} title={title} subtitle={subtitle} onPress={handlePress} />;
});

/** A climber as the top result: their circle, their name, "Climber". */
export const TopClimberResult = memo(function TopClimberResult({
  creator,
  onOpenCreator,
}: {
  creator: PlaylistCreator;
  onOpenCreator: (creator: PlaylistCreator) => void;
}) {
  const { t } = useTranslation('playlists');
  const handlePress = useCallback(() => onOpenCreator(creator), [onOpenCreator, creator]);
  const art = useMemo(
    () => <Avatar uri={creator.avatarUrl ?? undefined} name={creator.displayName} size={TOP_CARD_ART} />,
    [creator.avatarUrl, creator.displayName],
  );
  return (
    <TopResultCard
      art={art}
      title={creator.displayName}
      subtitle={t('library.search.climberMeta')}
      onPress={handlePress}
      accessibilityHint={t('library.search.creatorHint')}
    />
  );
});

function thumbnailBoard(board: BrowseBoard) {
  return { boardType: board.boardType, layoutId: board.layoutId, sizeId: board.sizeId, setIds: board.setIds };
}

/** A board the query names as the top result: "MoonBoard", "Board · 6 layouts". Opens that brand's playlists. */
export const TopBoardResult = memo(function TopBoardResult({
  match,
  onOpenBoard,
  onArtReadiness,
}: {
  match: BoardBrandMatch;
  onOpenBoard: (match: BoardBrandMatch) => void;
  onArtReadiness?: SearchArtReadiness;
}) {
  const { t } = useTranslation('playlists');
  const handlePress = useCallback(() => onOpenBoard(match), [onOpenBoard, match]);
  const { preview, boardType } = match;
  const artKey = `top:${boardType}`;
  const handleReadiness = useCallback(
    (readiness: BoardArtReadiness) => onArtReadiness?.(artKey, readiness),
    [onArtReadiness, artKey],
  );
  const board = useMemo(() => (preview ? thumbnailBoard(preview) : null), [preview]);
  const art = useMemo(
    () => (board ? <BoardThumbnail board={board} size={TOP_CARD_ART} onArtReadinessChange={handleReadiness} /> : null),
    [board, handleReadiness],
  );
  return (
    <TopResultCard
      art={art}
      title={match.label}
      subtitle={t('library.search.boardMeta', { count: match.layoutCount })}
      onPress={handlePress}
    />
  );
});

// --- Recents ---------------------------------------------------------------

type RecentRowProps = {
  recent: StoredPlaylistSearchRecent;
  /** The key `forgetPlaylistSearchRecent` takes. */
  recentKey: string;
  onPressRecent: (recent: StoredPlaylistSearchRecent) => void;
  onRemoveRecent: (key: string) => void;
};

/** A recent: a query searches again, a playlist or climber opens again. The ✕ forgets it. */
export const RecentRow = memo(function RecentRow({ recent, recentKey, onPressRecent, onRemoveRecent }: RecentRowProps) {
  const { t } = useTranslation('playlists');
  const { systemColors } = useTheme();
  const handlePress = useCallback(() => onPressRecent(recent), [onPressRecent, recent]);
  const handleRemove = useCallback(() => onRemoveRecent(recentKey), [onRemoveRecent, recentKey]);

  let title: string;
  let subtitle: string | null = null;
  let hint: string | undefined;
  let art: ReactNode;
  switch (recent.kind) {
    case 'query':
      title = recent.query;
      hint = t('library.search.recentHint');
      art = (
        <View style={[styles.queryGlyph, { backgroundColor: systemColors.fill }]}>
          <Icon name="search" size={18} color={systemColors.secondaryLabel} />
        </View>
      );
      break;
    case 'playlist':
      title = recent.name;
      subtitle = recent.creatorName ? t('library.search.playlistMeta', { creatorName: recent.creatorName }) : null;
      art = (
        <PlaylistPreviewSquare
          color={recent.color ?? undefined}
          icon={recent.icon ?? undefined}
          size={SEARCH_ROW_ART}
        />
      );
      break;
    case 'climber':
      title = recent.displayName;
      subtitle = t('library.search.climberMeta');
      hint = t('library.search.creatorHint');
      art = <Avatar uri={recent.avatarUrl ?? undefined} name={recent.displayName} size={SEARCH_ROW_ART} />;
      break;
  }

  return (
    <View style={styles.recentRow}>
      <View style={styles.recentTarget}>
        <SearchResultRow
          art={art}
          title={title}
          subtitle={subtitle}
          minHeight={52}
          onPress={handlePress}
          accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}
          accessibilityHint={hint}
        />
      </View>
      <PressableSurface
        onPress={handleRemove}
        accessibilityRole="button"
        accessibilityLabel={t('library.search.removeRecentA11y', { name: title })}
        style={styles.removeTarget}
      >
        <Icon name="close" size={14} color={systemColors.secondaryLabel} />
      </PressableSurface>
    </View>
  );
});

// --- Browse ----------------------------------------------------------------

const BrowseTileView = memo(function BrowseTileView({
  tile,
  onPressTile,
  onArtReadiness,
}: {
  tile: BrowseTile;
  onPressTile: (tile: BrowseTile) => void;
  onArtReadiness?: SearchArtReadiness;
}) {
  const { systemColors } = useTheme();
  const handlePress = useCallback(() => onPressTile(tile), [onPressTile, tile]);
  const tileStyle = useMemo(() => [styles.tile, { backgroundColor: tile.color }], [tile.color]);
  const titleColor = readableTextColor(tile.color);
  const board = tile.kind === 'board' ? tile.board : null;
  const thumbnail = useMemo(() => (board ? thumbnailBoard(board) : null), [board]);
  const tileKey = tile.key;
  const handleReadiness = useCallback(
    (readiness: BoardArtReadiness) => onArtReadiness?.(tileKey, readiness),
    [onArtReadiness, tileKey],
  );
  const artCardStyle = useMemo(
    () => [styles.tileArt, { backgroundColor: systemColors.background }],
    [systemColors.background],
  );
  return (
    <PressableSurface
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityLabel={tile.title}
      style={tileStyle}
    >
      {/* Never cut: at large text sizes the tile grows instead, and keeps its title clear of the drawing. */}
      <Text variant="headline" color={titleColor} style={thumbnail ? styles.tileTitleWithArt : styles.tileTitle}>
        {tile.title}
      </Text>
      {thumbnail ? (
        // The bare board drawing tucked into the corner on its own dark card, like a cover.
        <View style={artCardStyle} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <BoardThumbnail board={thumbnail} size={TILE_BOARD_ART} onArtReadinessChange={handleReadiness} />
        </View>
      ) : null}
    </PressableSurface>
  );
});

/** One row of the Browse grid: two tiles, or one and an empty slot. */
export const BrowseTileRow = memo(function BrowseTileRow({
  tiles,
  onPressTile,
  onArtReadiness,
}: {
  tiles: readonly BrowseTile[];
  onPressTile: (tile: BrowseTile) => void;
  onArtReadiness?: SearchArtReadiness;
}) {
  return (
    <View style={styles.tileRow}>
      {tiles.map((tile) => (
        <BrowseTileView key={tile.key} tile={tile} onPressTile={onPressTile} onArtReadiness={onArtReadiness} />
      ))}
      {tiles.length === 1 ? <View style={styles.tileSpacer} /> : null}
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: GUTTER,
    paddingVertical: spacing[1],
    gap: spacing[3],
  },
  rowArt: {
    width: SEARCH_ROW_ART,
    height: SEARCH_ROW_ART,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rowTrailing: {
    flexShrink: 0,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  stack: {
    width: SEARCH_ROW_ART,
    height: SEARCH_ROW_ART,
  },
  stackLayer: {
    position: 'absolute',
  },
  circles: {
    paddingHorizontal: GUTTER,
    gap: spacing[4],
  },
  circle: {
    width: CLIMBER_CIRCLE + spacing[3],
    alignItems: 'center',
    gap: spacing[2],
  },
  circleName: {
    textAlign: 'center',
  },
  cardGutter: {
    paddingHorizontal: GUTTER,
  },
  topCard: {
    minHeight: 116,
    borderRadius: borderRadius.lg,
    borderCurve: 'continuous',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[4],
    gap: spacing[4],
  },
  topCardArt: {
    width: TOP_CARD_ART,
    height: TOP_CARD_ART,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topCardText: {
    flex: 1,
    minWidth: 0,
    gap: spacing[1],
  },
  queryGlyph: {
    width: SEARCH_ROW_ART,
    height: SEARCH_ROW_ART,
    borderRadius: SEARCH_ROW_ART / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingEnd: spacing[1],
  },
  recentTarget: {
    flex: 1,
    minWidth: 0,
  },
  removeTarget: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileRow: {
    flexDirection: 'row',
    gap: spacing[2],
    paddingHorizontal: GUTTER,
    paddingBottom: spacing[2],
  },
  tile: {
    flex: 1,
    minHeight: TILE_HEIGHT,
    borderRadius: 10,
    borderCurve: 'continuous',
    overflow: 'hidden',
    padding: spacing[3],
  },
  tileSpacer: {
    flex: 1,
  },
  tileTitle: {
    fontWeight: '700',
  },
  tileTitleWithArt: {
    fontWeight: '700',
    // The rotated drawing reaches this far up from the tile's bottom edge.
    marginBottom: TILE_ART_REACH,
  },
  tileArt: {
    position: 'absolute',
    right: -6,
    bottom: -14,
    padding: 3,
    borderRadius: 6,
    borderCurve: 'continuous',
    transform: [{ rotate: '25deg' }],
  },
});
