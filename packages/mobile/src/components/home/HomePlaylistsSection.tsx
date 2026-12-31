import { memo, useCallback, useMemo } from 'react';
import type { ListRenderItem } from '@shopify/flash-list';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { useSmartPlaylistCounts } from '@boardsesh/playlists-react';
import type { SmartPlaylistType } from '@boardsesh/graphql/operations/playlists';
import { DiscoverSmartPlaylistCard } from '../playlist/DiscoverPlaylistCard';
import { PlaylistShelf } from '../playlist/PlaylistShelf';
import type { PlaylistCardTextSource } from '../playlist/playlist-card-layout';
import { useScopedRouter as useRouter } from '../../lib/routing/scoped-navigation';
import { useAuthToken } from '../../lib/graphql/use-auth-token';
import { track } from '../../lib/analytics';
import { hapticLight } from '../../lib/haptics';
import { smartPlaylistByType, smartPlaylistHref, type SmartPlaylistPresentation } from '../../lib/smart-playlists';
import { useAuth } from '../../providers/auth-provider';
import { useBoardWeek } from './board-week/use-board-week';

// Climbs to try next, at the climber's level and not sent yet (#7689). Projects
// get their own shelf (#7691); Climb later has a tile on Discover.
// At your level is last: it has a quick tile higher up, and the first cover would repeat it.
const HOME_SMART_PLAYLIST_TYPES: readonly SmartPlaylistType[] = [
  'RECOMMENDED_HIDDEN_GEMS',
  'RECOMMENDED_FRESH',
  'RECOMMENDED_AT_LEVEL',
];
const HOME_SMART_PLAYLISTS = HOME_SMART_PLAYLIST_TYPES.flatMap((type) => smartPlaylistByType(type) ?? []);

/** A list on the shelf: scalars, so a new answer re-draws only the card whose count changed. */
type ShelfList = { preset: SmartPlaylistPresentation; name: string; countLabel: string | null };

const listKey = ({ preset }: ShelfList) => preset.type;
/** A smart list has no grades to print on its cover, so the line under the title is how many climbs. */
const listText = ({ name, countLabel }: ShelfList): PlaylistCardTextSource => ({
  title: name,
  grade: null,
  detail: countLabel,
});
const noop = () => {};

/**
 * "At your level, unsent": the Hidden gems, New and At your level smart
 * playlists on Discover's own cover cards. All playlists, in the header, opens Discover.
 *
 * The counts come from the network. Without them (no signal, still loading)
 * the cards show without a count, and each list shows its own offline state.
 */
export const HomePlaylistsSection = memo(function HomePlaylistsSection() {
  const { t } = useTranslation('playlists');
  const { t: tFeed } = useTranslation('feed');
  const router = useRouter();
  const { isAuthenticated } = useAuth();
  const { data: token = null, isLoading: tokenLoading } = useAuthToken();
  // Discover's own query key, so a visit to either warms the other.
  const countsQuery = useSmartPlaylistCounts({ token, tokenLoading, isAuthenticated });
  const countByType = useMemo(
    () => new Map((countsQuery.data ?? []).map((smartCount) => [smartCount.type, smartCount.count])),
    [countsQuery.data],
  );

  // This week on your board already has New for the board on the card. With it the card says that count and opens on
  // that board, as See all there does. Without it, both are for the board the server picks.
  const week = useBoardWeek({ asks: false });
  const newCount = week?.new.totalCount;
  const { uuid: boardUuid, sizeId, angle } = week?.board ?? {};
  const newBoard = useMemo(
    () =>
      boardUuid !== undefined && sizeId !== undefined && angle !== undefined ? { boardUuid, sizeId, angle } : undefined,
    [boardUuid, sizeId, angle],
  );

  const openSmartPlaylist = useCallback(
    (smartType: SmartPlaylistType) => {
      hapticLight();
      track(SHARED_EVENTS.HomeSectionTapped, { section: 'playlists', target: smartType });
      // With its anchor: a Discover tab that has not been opened yet would
      // otherwise hold only this list, and back would leave Discover's main page
      // unreachable (the JS tab bars mount tabs lazily).
      const board = smartType === 'RECOMMENDED_FRESH' ? newBoard : undefined;
      router.push(smartPlaylistHref(smartType, 'home', board), { withAnchor: true });
    },
    [router, newBoard],
  );
  const openAllPlaylists = useCallback(() => {
    hapticLight();
    track(SHARED_EVENTS.HomeSectionTapped, { section: 'playlists', target: 'all' });
    router.navigate('/(tabs)/discover');
  }, [router]);

  const lists = useMemo<ShelfList[]>(
    () =>
      HOME_SMART_PLAYLISTS.map((preset) => {
        const counted = countByType.get(preset.type);
        const count = preset.type === 'RECOMMENDED_FRESH' ? (newCount ?? counted) : counted;
        return {
          preset,
          name: t(preset.titleI18nKey),
          countLabel: count === undefined ? null : t('detail.climbCount', { count }),
        };
      }),
    [countByType, newCount, t],
  );
  const renderList = useCallback<ListRenderItem<ShelfList>>(
    ({ item: { preset, name, countLabel } }) => (
      <DiscoverSmartPlaylistCard
        smartType={preset.type}
        name={name}
        size="large"
        color={preset.color}
        icon={preset.icon}
        mutedDetail={countLabel}
        onOpen={openSmartPlaylist}
        testID={`home-playlists-${preset.slug}`}
      />
    ),
    [openSmartPlaylist],
  );
  return (
    <PlaylistShelf
      title={tFeed('mobile.home.sections.playlists.title')}
      items={lists}
      renderItem={renderList}
      keyExtractor={listKey}
      cardText={listText}
      cardSize="large"
      hasMore={false}
      onEndReached={noop}
      actionLabel={tFeed('mobile.home.sections.playlists.all')}
      onActionPress={openAllPlaylists}
      actionTestID="home-playlists-all"
      testID="home-section-playlists"
    />
  );
});
