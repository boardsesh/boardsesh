import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { SmartPlaylistType } from '@boardsesh/graphql/operations/playlists';
import type { PlaylistEmptyKind } from '../../lib/playlists/playlist-view';
import type { IconName } from '../icon-map';
import type { PlaylistDetailEmptyAction, PlaylistDetailEmptyState } from '../playlist/playlist-detail-types';

type UseSmartListEmptyStateArgs = {
  type: SmartPlaylistType | undefined;
  /** The list did not load, and there is nothing older to show. */
  failed: boolean;
  /** How the filters emptied the list, or null when they did not. */
  emptyKind: PlaylistEmptyKind | null;
  /** The climb name the filter looked for. */
  queriedName: string;
  /** What the list itself says with no climbs in it, for one with its own words (Climb later). */
  ownEmptyState: PlaylistDetailEmptyState | undefined;
  onRetry: () => void;
  onClearFilters: () => void;
};

type SmartListEmptyState = {
  emptyMessage: string;
  emptyState: PlaylistDetailEmptyState | undefined;
  emptyIcon: IconName | undefined;
  emptyAction: PlaylistDetailEmptyAction | undefined;
};

/**
 * What an empty smart list says. A failed load (a view can be rate limited, and
 * a big list costs more to sort) says so and offers a retry. A list filtered to
 * nothing is worded for the filter, and wins over the list's own prompt, which is
 * for a list with no climbs at all.
 */
export function useSmartListEmptyState({
  type,
  failed,
  emptyKind,
  queriedName,
  ownEmptyState,
  onRetry,
  onClearFilters,
}: UseSmartListEmptyStateArgs): SmartListEmptyState {
  const { t } = useTranslation('playlists');

  const emptyMessage = useMemo(() => {
    if (failed) {
      return t('detail.errors.loadTitle');
    }
    switch (emptyKind) {
      case 'noName':
        return t('detail.view.empty.noName', { name: queriedName });
      case 'noBoardFit':
        return t('detail.view.empty.noBoardFit');
      case 'allSent':
        return t('detail.view.empty.allSent');
      case 'noMatch':
        return t('detail.view.empty.noMatch');
      case null:
        if (ownEmptyState) {
          return ownEmptyState.title;
        }
        if (type === 'FIVE_STARS') {
          return t('library.smart.fiveStars.empty.title');
        }
        return type === 'CREATED_CLIMBS' ? t('library.smart.createdClimbs.empty.title') : t('library.smart.empty');
    }
  }, [failed, emptyKind, queriedName, type, ownEmptyState, t]);

  const emptyState = useMemo<PlaylistDetailEmptyState | undefined>(() => {
    if (failed) {
      return { icon: 'error', title: emptyMessage, supporting: t('detail.errors.loadDescription') };
    }
    if (emptyKind) {
      return { icon: 'filter', title: emptyMessage };
    }
    if (ownEmptyState) {
      return ownEmptyState;
    }
    if (type === 'CREATED_CLIMBS') {
      return {
        icon: 'boards',
        title: t('library.smart.createdClimbs.empty.title'),
        supporting: t('library.smart.createdClimbs.empty.supporting'),
      };
    }
    // Named Liked Climbs, but nothing on a climb says like: five stars put it here.
    if (type === 'FIVE_STARS') {
      return {
        icon: 'star',
        title: emptyMessage,
        supporting: t('library.smart.fiveStars.empty.supporting'),
        supportingOnGlass: true,
      };
    }
    // The other smart lists fall back to the generic message.
    return undefined;
  }, [failed, emptyKind, emptyMessage, ownEmptyState, type, t]);

  const resolveEmptyIcon = (): IconName | undefined => {
    if (failed) {
      return 'error';
    }
    if (emptyKind) {
      return 'filter';
    }
    return ownEmptyState?.icon ?? (type === 'FIVE_STARS' ? 'star' : undefined);
  };

  const emptyAction = useMemo<PlaylistDetailEmptyAction | undefined>(() => {
    if (failed) {
      return { label: t('detail.errors.tryAgain'), onPress: () => onRetry() };
    }
    return emptyKind ? { label: t('detail.view.clearFilters'), onPress: onClearFilters } : undefined;
  }, [failed, onRetry, emptyKind, onClearFilters, t]);

  return { emptyMessage, emptyState, emptyIcon: resolveEmptyIcon(), emptyAction };
}
