import { memo, useCallback, useMemo, type ReactNode } from 'react';
import type { ListRenderItemInfo } from '@shopify/flash-list';
import { useTranslation } from 'react-i18next';
import type { GymPickRow } from '@boardsesh/graphql/operations';
import { usePlaylistGradeBand } from '../../hooks/use-playlist-grade-band';
import { captionGrade } from '../../lib/discover/discover-card-social';
import { playlistCoverRenderProps, resolvePlaylistCoverRender } from '../../lib/playlists/playlist-cover-board';
import { playlistCoverGradeProps } from '../../lib/playlists/playlist-cover-grade';
import { PlaylistCard, type PlaylistCardProps } from '../playlist/PlaylistCard';
import { PlaylistShelf } from '../playlist/PlaylistShelf';
import type { ShelfCaptionAction } from '../ShelfHeader';
import type { PlaylistCardSize, PlaylistCardTextSource } from '../playlist/playlist-card-layout';
import { AddGymPickCard } from './AddGymPickCard';

/** A card on the shelf: one of the gym's picks, or staff's + card after them. */
type ShelfItem = { kind: 'pick'; pick: GymPickRow; index: number } | { kind: 'add' };

const ADD_ITEM: ShelfItem = { kind: 'add' };

const shelfItemKey = (item: ShelfItem) =>
  item.kind === 'add' ? 'add' : `${item.pick.board.uuid}:${item.pick.playlist.uuid}`;

const noop = () => {};

type GymPickCardProps = Omit<PlaylistCardProps, 'onPress' | 'muted'> & {
  position: number;
  mutedGrade: string | null;
  mutedDetail: string | null;
  onOpen: (position: number) => void;
};

/**
 * A pick's card: `DiscoverPlaylistCard` opened by its place on the shelf rather
 * than by list uuid, because a gym may pick the same list for two boards and
 * each card binds its own. Scalar props keep it memoized across refetches.
 */
const GymPickCard = memo(function GymPickCard({
  position,
  mutedGrade,
  mutedDetail,
  onOpen,
  ...display
}: GymPickCardProps) {
  const muted = useMemo(() => ({ grade: mutedGrade, detail: mutedDetail }), [mutedGrade, mutedDetail]);
  const handlePress = useCallback(() => onOpen(position), [onOpen, position]);
  return <PlaylistCard {...display} muted={muted} onPress={handlePress} />;
});

export type GymPicksShelfProps = {
  picks: readonly GymPickRow[];
  /** `large` (160) on the gym page, `small` (104) on Climbs. */
  size: PlaylistCardSize;
  title: string;
  /** "Chosen by the {gym} team." for climbers; who sees the shelf, for staff. Left out when the gym has no name to show. */
  caption?: string;
  /** Climbs makes the caption a link to the gym page. Keep it stable. */
  captionAction?: ShelfCaptionAction;
  /** The header's trailing item: Edit for staff, ✕ for climbers. */
  headerAction?: ReactNode;
  /** `position` is the card's 0-based place as drawn. */
  onOpenPick: (pick: GymPickRow, position: number) => void;
  /** Staff only: a "Pick a list" card after the last pick (alone, with none). */
  onAddPick?: () => void;
  testID?: string;
};

/**
 * A gym's "New here?" lists on the Discover cards and shelf: each pick's grade
 * cover drawn on the pick's own board, the climb count under the title. The
 * gym page and Climbs both draw it; they differ only in card size and header.
 */
export const GymPicksShelf = memo(function GymPicksShelf({
  picks,
  size,
  title,
  caption,
  captionAction,
  headerAction,
  onOpenPick,
  onAddPick,
  testID,
}: GymPicksShelfProps) {
  const { t: tPlaylists } = useTranslation('playlists');
  const { t: tBoards } = useTranslation('boards');
  const formatGradeBand = usePlaylistGradeBand();

  const items = useMemo<readonly ShelfItem[]>(() => {
    const pickItems: ShelfItem[] = picks.map((pick, index) => ({ kind: 'pick', pick, index }));
    return onAddPick ? [...pickItems, ADD_ITEM] : pickItems;
  }, [picks, onAddPick]);

  // A grade cover prints the grades, so the line under it says how many climbs.
  const cardText = useCallback(
    (item: ShelfItem): PlaylistCardTextSource => {
      if (item.kind === 'add') {
        return { title: tBoards('mobile.gymPicks.addCard'), grade: null, detail: null };
      }
      const { playlist } = item.pick;
      return {
        title: playlist.name,
        grade: captionGrade(
          formatGradeBand(playlist.gradeSummary, playlist.boardType),
          playlistCoverGradeProps(playlist.boardType, playlist.gradeSummary),
        ),
        detail: tPlaylists('detail.climbCount', { count: playlist.climbCount }),
      };
    },
    [formatGradeBand, tPlaylists, tBoards],
  );

  const openAt = useCallback(
    (position: number) => {
      const pick = picks[position];
      if (pick) {
        onOpenPick(pick, position);
      }
    },
    [picks, onOpenPick],
  );

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<ShelfItem>) => {
      if (item.kind === 'add') {
        return <AddGymPickCard size={size} onPress={onAddPick ?? noop} />;
      }
      const { board, playlist } = item.pick;
      const text = cardText(item);
      return (
        <GymPickCard
          position={item.index}
          coverId={playlist.uuid}
          name={text.title}
          size={size}
          color={playlist.color ?? undefined}
          icon={playlist.icon ?? undefined}
          mutedGrade={text.grade ?? null}
          mutedDetail={text.detail ?? null}
          onOpen={openAt}
          {...playlistCoverRenderProps(
            resolvePlaylistCoverRender(playlist.boardType, playlist.coverClimbs?.[0], {
              boardName: board.boardType,
              layoutId: board.layoutId,
              sizeId: board.sizeId,
              setIds: board.setIds,
              angle: board.angle,
            }),
          )}
          {...playlistCoverGradeProps(playlist.boardType, playlist.gradeSummary)}
        />
      );
    },
    [size, onAddPick, cardText, openAt],
  );

  return (
    <PlaylistShelf
      title={title}
      caption={caption}
      captionAction={captionAction}
      trailing={headerAction}
      items={items}
      renderItem={renderItem}
      keyExtractor={shelfItemKey}
      cardText={cardText}
      hasMore={false}
      onEndReached={noop}
      cardSize={size}
      testID={testID}
    />
  );
});
