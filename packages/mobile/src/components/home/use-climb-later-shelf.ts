import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import { useSmartPlaylist } from '@boardsesh/playlists-react';
import type { ClimbLaterSave } from '@boardsesh/climb-actions';
import type { Climb } from '@boardsesh/queue';
import { getDatabaseHandle } from '../../db';
import { getSavedClimbsLocal, type LocalClimbLaterListResponse } from '../../db/queries/get-climb-later-list-local';
import { useClimbLaterSaves, useClimbLaterStatus } from '../../hooks/use-climb-later-saves';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { useIsAppBackgrounded } from '../../lib/app-visibility';
import { asSavedClimb } from '../../lib/climb-later/saved-climb-view';
import { toQueueClimbs } from '../../lib/climb-types';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import { activeBoardListInput } from '../../lib/playlists/active-board-input';
import { resolvePlaylistClimbRenderBoard } from '../../lib/playlists/playlist-climb-render-board';
import { usePlaylistRenderBoard, type PlaylistRenderBoard } from '../../lib/playlists/use-playlist-render-board';
import { useOfflineDownloadsEnabled } from '../../providers/feature-flags-provider';
import { useShownProjects } from './use-shown-projects';

const SHELF_ROWS = 3;
/**
 * How many saves are looked at to fill the three rows, when some are on boards
 * this phone has no copy of. The list's own page is as long.
 */
const CANDIDATES = 20;

export type ClimbLaterShelfRow = {
  /** Mirrored and at the angle it opens at (`asSavedClimb`). */
  climb: Climb;
  /** The climber's own board when the climb goes on it, else the climb's. */
  board: PlaylistRenderBoard;
  /** Null when the save has no angle. */
  savedAngle: number | null;
};

export type ClimbLaterShelf = {
  /** At most three. None when the climbs are saved but neither the phone nor the server could name one. */
  rows: readonly ClimbLaterShelfRow[];
  /** How many climbs the list holds. */
  total: number;
};

const NO_SAVES: readonly ClimbLaterSave[] = [];

const climbKey = (boardType: string, climbUuid: string) => `${boardType}\u0000${climbUuid}`;
/** The climb the list shows for a save: a saved duplicate stands for the climb it duplicates. */
const listedKey = (save: ClimbLaterSave) => climbKey(save.boardType, save.canonicalUuid ?? save.climbUuid);

function toShelfRow(
  save: ClimbLaterSave,
  climb: Climb | undefined,
  activeBoard: PlaylistRenderBoard | null,
): ClimbLaterShelfRow | null {
  if (!climb) {
    return null;
  }
  const saved = asSavedClimb(climb, activeBoard);
  const resolved = resolvePlaylistClimbRenderBoard(saved, activeBoard);
  if (!resolved) {
    return null;
  }
  // On the climber's own board it opens at that board's angle, so a tick is
  // logged right. On any other, at the angle it was saved at.
  const board = activeBoard && !resolved.incompatible ? activeBoard : { ...resolved.renderBoard, angle: saved.angle };
  return { climb: saved, board, savedAngle: save.angle };
}

/**
 * The three newest climbs on Climb later (#6002), for Home. Null when there is
 * nothing to draw: nothing saved, signed out, a server without the list, or a
 * first read still running.
 *
 * Which climbs are saved comes from the store every save button reads, so a send
 * or a removal takes a row off at once. Their names and holds come from this
 * phone, and only when it does not know one of the first three from the server,
 * with the request and the cache entry of the list itself: See all then opens on
 * rows that are there already.
 */
export function useClimbLaterShelf({ projectsShow }: { projectsShow: boolean }): ClimbLaterShelf | null {
  const saves = useClimbLaterSaves();
  const isSupported = useClimbLaterStatus() === 'ready';
  const wanted = isSupported && saves.length > 0;
  const { userId: viewerId } = useStoredUserId(wanted);
  const projects = useShownProjects(wanted && projectsShow);
  const isFocused = useIsFocused();
  const isBackgrounded = useIsAppBackgrounded();
  const onScreen = isFocused && !isBackgrounded;
  const activeBoard = useActiveBoard();
  const { renderBoard } = usePlaylistRenderBoard(null);
  const activeBoardInput = useMemo(() => activeBoardListInput(activeBoard.data), [activeBoard.data]);

  const candidates = useMemo(() => {
    if (!wanted) {
      return NO_SAVES;
    }
    const inProjects = new Set(projects.map(({ latest }) => climbKey(latest.boardType, latest.climbUuid)));
    return saves
      .filter((save) => !inProjects.has(listedKey(save)) && !inProjects.has(climbKey(save.boardType, save.climbUuid)))
      .slice(0, CANDIDATES);
  }, [wanted, saves, projects]);
  const canRead = candidates.length > 0 && !!viewerId && !activeBoard.isPending;

  const localReads = useOfflineDownloadsEnabled();
  const savedRefs = useMemo(() => candidates.map((save) => [listedKey(save), save.angle]), [candidates]);
  const local = useQuery({
    // The pull of any table a row is read from invalidates this (`invalidate-keys.ts`).
    queryKey: ['localSavedClimbs', viewerId ?? '', savedRefs, activeBoardInput ?? null],
    enabled: canRead && localReads,
    // A phone that could not answer yet is asked again at the next visit.
    staleTime: (query) => (query.state.data === null ? 0 : Infinity),
    subscribed: onScreen,
    // A local read must not wait on the network.
    networkMode: 'always',
    // Taking one climb off asks for the rest again. They stay up meanwhile.
    placeholderData: (previous, previousQuery) => (previousQuery?.queryKey[1] === viewerId ? previous : undefined),
    queryFn: async (): Promise<Climb[] | null> => {
      const db = getDatabaseHandle();
      const climbs = db && viewerId ? await getSavedClimbsLocal(db, candidates, activeBoardInput, viewerId) : null;
      return climbs && toQueueClimbs(climbs);
    },
  });
  const localClimbs = local.data;
  const localAnswered = !localReads || local.isError || localClimbs !== undefined;

  const localKeys = useMemo(
    () => new Set((localClimbs ?? []).map((climb) => climbKey(climb.boardType ?? '', climb.uuid))),
    [localClimbs],
  );
  const missesOne = candidates.slice(0, SHELF_ROWS).some((save) => !localKeys.has(listedKey(save)));
  const { query: list, allClimbs: listedClimbs } = useSmartPlaylist({
    smartPlaylistType: 'CLIMB_LATER',
    userId: viewerId ?? '',
    activeBoardInput,
    // Holds the request back, nothing more: a list read earlier still answers.
    tokenLoading: !(canRead && localAnswered && !local.isPlaceholderData && missesOne && onScreen),
  });
  const listedPage: LocalClimbLaterListResponse['smartPlaylist'] | undefined = list.data?.pages[0];
  // With no signal the request waits, or this phone answers it and counts what it is missing.
  const serverFailed = list.isError || list.fetchStatus === 'paused' || (listedPage?.notOnPhoneCount ?? 0) > 0;
  const settled = localAnswered && (!missesOne || local.isPlaceholderData || listedPage !== undefined || serverFailed);

  return useMemo(() => {
    if (!canRead) {
      return null;
    }
    const climbs = new Map<string, Climb>();
    for (const climb of [...listedClimbs, ...(localClimbs ?? [])]) {
      climbs.set(climbKey(climb.boardType ?? '', climb.uuid), climb);
    }
    const rows: ClimbLaterShelfRow[] = [];
    // Until the server has answered, only the rows that will stay: a climb from
    // further down would go again when a newer one is named.
    for (const save of settled ? candidates : candidates.slice(0, SHELF_ROWS)) {
      const row = rows.length < SHELF_ROWS ? toShelfRow(save, climbs.get(listedKey(save)), renderBoard) : null;
      if (row) {
        rows.push(row);
      }
    }
    if (rows.length === 0 && !(settled && missesOne && serverFailed)) {
      return null;
    }
    return { rows, total: saves.length };
  }, [canRead, candidates, listedClimbs, localClimbs, missesOne, renderBoard, saves, serverFailed, settled]);
}
