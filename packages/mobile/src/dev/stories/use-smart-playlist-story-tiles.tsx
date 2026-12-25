import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { SmartPlaylistType } from '@boardsesh/graphql/operations/playlists';
import { DiscoverSmartQuickTile } from '../../components/playlist/DiscoverPlaylistCard';
import type { DiscoverQuickGridTile } from '../../components/playlist/DiscoverQuickGrid';
import { smartPlaylistByType } from '../../lib/smart-playlists';

const noop = () => {};

/** Discover's tiles for these smart lists, on their colour covers. `types` must keep its identity. */
export function useSmartPlaylistStoryTiles(types: readonly SmartPlaylistType[]): DiscoverQuickGridTile[] {
  const { t } = useTranslation('playlists');
  return useMemo(
    () =>
      types.map((type) => {
        const preset = smartPlaylistByType(type);
        return {
          key: type,
          element: (
            <DiscoverSmartQuickTile
              smartType={type}
              title={preset ? t(preset.titleI18nKey) : type}
              icon={preset?.icon}
              color={preset?.color}
              onOpen={noop}
            />
          ),
        };
      }),
    [types, t],
  );
}
