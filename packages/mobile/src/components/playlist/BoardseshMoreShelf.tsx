import { memo, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { ListRenderItemInfo } from '@shopify/flash-list';
import { router } from 'expo-router';
import type { DiscoverablePlaylist, SmartPlaylistType } from '@boardsesh/graphql/operations/playlists';
import { useCommunityPlaylists, useSmartPlaylistCounts } from '@boardsesh/playlists-react';
import { playlistMixKind } from '@boardsesh/playlist-covers';
import { usePlaylistGradeBand } from '../../hooks/use-playlist-grade-band';
import {
  BOARDSESH_FOOTER_PAGE_SIZE,
  boardseshFooterInput,
  boardseshFooterLists,
} from '../../lib/discover/boardsesh-footer';
import {
  generatedPlaylistDisplay,
  RECOMMENDED_SMART_PLAYLIST_TYPES,
  type MixPreference,
} from '../../lib/discover/discover-hub-model';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import { useAuthToken } from '../../lib/graphql/use-auth-token';
import { SMART_PLAYLISTS, smartPlaylistHref, type SmartPlaylistPresentation } from '../../lib/smart-playlists';
import { useAuth } from '../../providers/auth-provider';
import { DiscoverPlaylistCard, DiscoverSmartPlaylistCard } from './DiscoverPlaylistCard';
import type { PlaylistCardTextSource } from './playlist-card-layout';
import { PlaylistShelf } from './PlaylistShelf';

type BoardseshMoreShelfProps = {
  title: string;
  /** The Boardsesh list on screen: its kind stays off the shelf. */
  playlist: { uuid: string; name: string; boardType: string; layoutId?: number | null };
};

type BoardseshCard =
  | { kind: 'playlist'; playlist: DiscoverablePlaylist }
  | { kind: 'smart'; preset: SmartPlaylistPresentation };

const SMART_BY_TYPE = new Map(SMART_PLAYLISTS.map((preset) => [preset.type, preset]));

function cardKey(card: BoardseshCard): string {
  return card.kind === 'smart' ? `smart:${card.preset.type}` : card.playlist.uuid;
}

function openPlaylist(uuid: string) {
  router.push({ pathname: '/(tabs)/discover/[playlist_uuid]', params: { playlist_uuid: uuid } });
}

function openSmartPlaylist(smartType: SmartPlaylistType) {
  router.push(smartPlaylistHref(smartType, 'discover'));
}

/**
 * The foot of a Boardsesh-made playlist: one list of each other kind on its
 * layout (one New benchmarks list, not one per angle), the one for the
 * climber's board, then the smart lists Boardsesh picks for a signed-in
 * climber, as Discover's More from Boardsesh does. Nothing at all while it
 * loads or when there is nothing to show, so the foot never jumps.
 */
export const BoardseshMoreShelf = memo(function BoardseshMoreShelf({ title, playlist }: BoardseshMoreShelfProps) {
  const { t } = useTranslation('playlists');
  const formatPlaylistGradeBand = usePlaylistGradeBand();
  const { isAuthenticated } = useAuth();
  const { data: token = null, isLoading: tokenLoading } = useAuthToken();
  const activeBoard = useActiveBoard().data ?? null;

  const { playlists } = useCommunityPlaylists({
    input: boardseshFooterInput(playlist.boardType, playlist.layoutId),
    pageSize: BOARDSESH_FOOTER_PAGE_SIZE,
  });
  const { data: smartCounts } = useSmartPlaylistCounts({ token, tokenLoading, isAuthenticated });

  const activeBoardType = activeBoard?.boardType;
  const activeLayoutId = activeBoard?.layoutId;
  const activeSizeId = activeBoard?.sizeId;
  const activeAngle = activeBoard?.angle;
  const preference = useMemo<MixPreference>(
    () => ({
      angle: activeAngle,
      board:
        activeBoardType != null && activeLayoutId != null && activeSizeId != null
          ? { boardType: activeBoardType, layoutId: activeLayoutId, sizeId: activeSizeId }
          : null,
    }),
    [activeBoardType, activeLayoutId, activeSizeId, activeAngle],
  );

  const { uuid, name, boardType, layoutId } = playlist;
  const cards = useMemo<BoardseshCard[]>(() => {
    const listCards: BoardseshCard[] = boardseshFooterLists(playlists, preference, {
      uuid,
      name,
      boardType,
      layoutId,
    }).map((entry) => ({ kind: 'playlist', playlist: entry }));
    const counts = new Map((smartCounts ?? []).map((smartCount) => [smartCount.type, smartCount.count]));
    const smartCards: BoardseshCard[] = isAuthenticated
      ? RECOMMENDED_SMART_PLAYLIST_TYPES.flatMap((type) => {
          const preset = SMART_BY_TYPE.get(type);
          return preset && (counts.get(type) ?? 0) > 0 ? [{ kind: 'smart' as const, preset }] : [];
        })
      : [];
    return [...listCards, ...smartCards];
  }, [playlists, preference, uuid, name, boardType, layoutId, smartCounts, isAuthenticated]);

  const pickedForYou = t('library.moreFromBoardsesh.forYou');
  const cardText = useCallback(
    (card: BoardseshCard): PlaylistCardTextSource => {
      if (card.kind === 'smart') {
        return { title: t(card.preset.titleI18nKey), detail: pickedForYou };
      }
      const display = generatedPlaylistDisplay(card.playlist.name);
      return {
        title: display.title,
        grade: formatPlaylistGradeBand(card.playlist.gradeSummary, card.playlist.boardType),
        detail: display.angle === null ? null : `${display.angle}°`,
      };
    },
    [formatPlaylistGradeBand, pickedForYou, t],
  );
  const renderItem = useCallback(
    ({ item: card }: ListRenderItemInfo<BoardseshCard>) => {
      const text = cardText(card);
      if (card.kind === 'smart') {
        return (
          <DiscoverSmartPlaylistCard
            smartType={card.preset.type}
            name={text.title}
            size="small"
            color={card.preset.color}
            icon={card.preset.icon}
            mutedDetail={text.detail}
            onOpen={openSmartPlaylist}
          />
        );
      }
      return (
        <DiscoverPlaylistCard
          uuid={card.playlist.uuid}
          name={text.title}
          size="small"
          color={card.playlist.color}
          icon={card.playlist.icon}
          mixKind={playlistMixKind(card.playlist)}
          mutedGrade={text.grade}
          mutedDetail={text.detail}
          onOpen={openPlaylist}
        />
      );
    },
    [cardText],
  );
  const noMore = useCallback(() => {}, []);

  if (cards.length === 0) {
    return null;
  }
  return (
    <PlaylistShelf
      title={title}
      items={cards}
      renderItem={renderItem}
      keyExtractor={cardKey}
      cardText={cardText}
      loading={false}
      hasMore={false}
      onEndReached={noMore}
      cardSize="small"
    />
  );
});
