import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { router } from 'expo-router';
import type { Climb } from '@boardsesh/queue';
import {
  GET_PLAYLIST_CLIMBS,
  type GetPlaylistClimbsInput,
  type GetPlaylistClimbsQueryResponse,
} from '@boardsesh/graphql/operations/playlists';
import { boardLooselyMatches } from '../boards/board-matches';
import { toQueueClimbs } from '../climb-types';
import { reportHandledError } from '../error-reporting';
import { offlineAwareRequest } from '../graphql/offline-request';
import { useActiveBoard } from '../graphql/use-active-board';
import { useIsSharedSession } from '../../providers/queue-provider';
import { useToast } from '../../providers/toast-provider';
import { playlistSourceId } from './playlist-view';
import { usePlaylistActivation, type PlaylistActivationPage } from './use-playlist-activation';

/** The first page a Play tap loads: enough for the player to start; the rest pages in behind it. */
const QUICK_PLAY_PAGE_SIZE = 20;

export type QuickPlayPlaylist = {
  uuid: string;
  name: string;
  boardType: string;
  /** The layout the playlist is for: its own, or the one most of its climbs are on. */
  layoutId: number | null;
};

export type PlaylistQuickPlay = {
  /**
   * Play is offered only when the playlist is for the active board: off it, the
   * playlist screen explains the mismatch, so a tap opens that instead.
   */
  canPlay: boolean;
  /** The first page is loading. */
  pending: boolean;
  play: () => void;
};

/**
 * Play a playlist from a screen that has not loaded its climbs (Discover's
 * hero, #8387), the same way the playlist screen's Play does: the shared
 * activation hook starts the first climb with the list as its track, honours
 * "Tapping a playlist loads it into my queue", and only previews in a crew.
 * Nothing is fetched until the tap.
 */
export function usePlaylistQuickPlay(playlist: QuickPlayPlaylist | null): PlaylistQuickPlay {
  const { t } = useTranslation('playlists');
  const { showToast } = useToast();
  const { data: activeBoard } = useActiveBoard();
  const isSharedSession = useIsSharedSession();
  const playlistUuid = playlist?.uuid ?? null;

  const canPlay =
    !!playlist &&
    !!activeBoard &&
    boardLooselyMatches(
      { boardName: playlist.boardType, layoutId: playlist.layoutId },
      { boardName: activeBoard.boardType, layoutId: activeBoard.layoutId },
    );

  const fetchPage = useCallback(
    async ({
      page,
      pageSize,
      board,
      signal,
    }: {
      page: number;
      pageSize: number;
      board: { boardName: string; layoutId: number; sizeId: number; setIds: string; angle: number };
      signal: AbortSignal;
    }): Promise<PlaylistActivationPage> => {
      if (!playlistUuid) {
        return { climbs: [], hasMore: false };
      }
      const input: GetPlaylistClimbsInput = {
        playlistId: playlistUuid,
        boardName: board.boardName,
        layoutId: board.layoutId,
        sizeId: board.sizeId,
        setIds: board.setIds,
        angle: board.angle,
        page,
        pageSize,
      };
      const response = await offlineAwareRequest<GetPlaylistClimbsQueryResponse>(
        GET_PLAYLIST_CLIMBS,
        { input },
        { signal },
      );
      return {
        climbs: toQueueClimbs(response.playlistClimbs.climbs),
        hasMore: response.playlistClimbs.hasMore,
        totalCount: response.playlistClimbs.totalCount,
      };
    },
    [playlistUuid],
  );

  // The first page, kept so the activation hook seeds its track from it.
  const [loadedClimbs, setLoadedClimbs] = useState<Climb[]>([]);
  const [pending, setPending] = useState(false);
  const [startClimb, setStartClimb] = useState<Climb | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const activation = usePlaylistActivation({
    sourceId: playlistSourceId(playlistUuid ?? '', null),
    allClimbs: loadedClimbs,
    fetchPage,
    label: playlist?.name,
    previewOnly: isSharedSession,
    refreshErrorMessage: 'Failed to refresh playlist suggestions:',
    honorPlaylistLoadSetting: true,
  });
  const activate = activation.activate;

  // Starts once the loaded page is what the activation hook holds, so the
  // track it builds is the playlist and not an empty list.
  useEffect(() => {
    if (!startClimb || loadedClimbs[0] !== startClimb) {
      return;
    }
    setStartClimb(null);
    void activate(startClimb);
  }, [activate, loadedClimbs, startClimb]);

  // A different playlist (the scope widened, the board changed) drops a
  // half-finished tap.
  useEffect(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setPending(false);
    setStartClimb(null);
    setLoadedClimbs([]);
  }, [playlistUuid]);
  useEffect(() => () => abortRef.current?.abort(), []);

  const play = useCallback(() => {
    // The ref, not `pending`: two taps inside one frame both see the old state
    // and would each fetch the first page.
    if (!playlistUuid || !activeBoard || abortRef.current) {
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setPending(true);
    fetchPage({
      page: 0,
      pageSize: QUICK_PLAY_PAGE_SIZE,
      board: {
        boardName: activeBoard.boardType,
        layoutId: activeBoard.layoutId,
        sizeId: activeBoard.sizeId,
        setIds: activeBoard.setIds,
        angle: activeBoard.angle,
      },
      signal: controller.signal,
    })
      .then(({ climbs }) => {
        if (controller.signal.aborted) {
          return;
        }
        if (climbs.length === 0) {
          // Nothing on this board's size or sets: the playlist screen says why.
          router.push(`/(tabs)/discover/${playlistUuid}`);
          return;
        }
        setLoadedClimbs(climbs);
        setStartClimb(climbs[0]);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        reportHandledError(error, { tags: { source: 'playlist', op: 'quick-play' } });
        showToast(t('library.hero.playFailed'), 'error');
      })
      .finally(() => {
        if (abortRef.current === controller) {
          abortRef.current = null;
          setPending(false);
        }
      });
  }, [activeBoard, fetchPage, playlistUuid, showToast, t]);

  return useMemo(() => ({ canPlay, pending, play }), [canPlay, pending, play]);
}
