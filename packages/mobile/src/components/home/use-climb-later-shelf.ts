import { useEffect, useMemo, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import type { ClimbLaterSave } from '@boardsesh/climb-actions';
import type { Climb } from '@boardsesh/queue';
import { getDatabaseHandle } from '../../db';
import { getSavedClimbsLocal } from '../../db/queries/get-climb-later-list-local';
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
import { climbKey, useClimbLaterFirstPage } from './use-climb-later-first-page';
import { useShownProjects } from './use-shown-projects';

const SHELF_ROWS = 3;
/**
 * How many saves are looked at to fill the three rows, when some are on boards
 * this phone has no copy of. The list's own page is as long.
 */
const CANDIDATES = 20;

export type ClimbLaterShelfRow = {
  /** At the angle it opens at (`asSavedClimb`). */
  climb: Climb;
  /** The climber's own board when the climb goes on it, else the climb's. */
  board: PlaylistRenderBoard;
  /** Null when the save has no angle. */
  savedAngle: number | null;
};

export type ClimbLaterShelf = {
  /** At most three. None when the climbs are saved but neither the phone nor the server could name one. */
  rows: readonly ClimbLaterShelfRow[];
  /** How many climbs the list holds, the sent ones included: See all opens on all of them. */
  total: number;
};

const NO_SAVES: readonly ClimbLaterSave[] = [];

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
  const isOnOwnBoard = activeBoard !== null && !resolved.incompatible;
  const board = isOnOwnBoard ? activeBoard : { ...resolved.renderBoard, angle: saved.angle };
  if (saved.angle === board.angle) {
    return { climb: saved, board, savedAngle: save.angle };
  }
  // Read before the climber turned their board: the row says which angle its grade is from.
  const statsAngle = saved.statsAngle === undefined ? saved.angle : saved.statsAngle;
  return { climb: { ...saved, angle: board.angle, statsAngle }, board, savedAngle: save.angle };
}

/** The climbs last drawn, and whose they were. */
type KeptClimbs = { viewerId: string; climbs: ReadonlyMap<string, Climb> };
const NO_CLIMBS: ReadonlyMap<string, Climb> = new Map();

/**
 * The three newest climbs on Climb later (#6002) that the climber has not sent,
 * for Home. Null when there is nothing to draw: nothing saved or everything sent,
 * signed out, a server without the list, or a first read still running.
 *
 * Which climbs are saved comes from the store every save button reads, so a send
 * or a removal takes a row off at once. Their names and holds come from this
 * phone and from the list's cached pages. Only when neither has one of the first
 * three is the server asked, for the list's first page (`useClimbLaterFirstPage`).
 *
 * Both answers belong to the climber's board and its angle. When those change,
 * the rows on screen stay until the new answers are in.
 */
export function useClimbLaterShelf({ projectsShow }: { projectsShow: boolean }): ClimbLaterShelf | null {
  const saves = useClimbLaterSaves();
  const isSupported = useClimbLaterStatus() === 'ready';
  const unsent = useMemo(() => saves.filter((save) => !save.isSent), [saves]);
  const wanted = isSupported && unsent.length > 0;
  const { userId: viewerId } = useStoredUserId(wanted);
  const projects = useShownProjects(wanted && projectsShow);
  const isFocused = useIsFocused();
  const isBackgrounded = useIsAppBackgrounded();
  const onScreen = isFocused && !isBackgrounded;
  const activeBoard = useActiveBoard();
  const { renderBoard } = usePlaylistRenderBoard(null);
  const activeBoardInput = useMemo(() => activeBoardListInput(activeBoard.data), [activeBoard.data]);

  const candidates = useMemo(() => {
    // No climb shows here and then moves up into the projects once the logbook is read.
    if (!wanted || !projects) {
      return NO_SAVES;
    }
    const inProjects = new Set(projects.map(({ latest }) => climbKey(latest.boardType, latest.climbUuid)));
    return unsent
      .filter((save) => !inProjects.has(listedKey(save)) && !inProjects.has(climbKey(save.boardType, save.climbUuid)))
      .slice(0, CANDIDATES);
  }, [wanted, unsent, projects]);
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

  const readClimbs = useMemo(
    () => new Map((localClimbs ?? []).map((climb) => [climbKey(climb.boardType ?? '', climb.uuid), climb])),
    [localClimbs],
  );
  const missingLocally = useMemo(
    () => candidates.slice(0, SHELF_ROWS).flatMap((save) => (readClimbs.has(listedKey(save)) ? [] : [listedKey(save)])),
    [candidates, readClimbs],
  );
  const canAsk = canRead && localAnswered && !local.isPlaceholderData;
  const { listedClimbs, missing, answer } = useClimbLaterFirstPage({
    viewerId: viewerId ?? '',
    activeBoardInput,
    wantedKeys: missingLocally,
    enabled: canAsk && onScreen,
  });
  const settled = localAnswered && (missing.length === 0 || local.isPlaceholderData || answer !== null);
  // The server listed the climbs and one of these was not among them.
  const isGone = canAsk && answer === 'listed';

  const keptRef = useRef<KeptClimbs | null>(null);
  const { shelf, drawn } = useMemo((): { shelf: ClimbLaterShelf | null; drawn: ReadonlyMap<string, Climb> } => {
    if (!canRead) {
      return { shelf: null, drawn: NO_CLIMBS };
    }
    const kept = keptRef.current?.viewerId === viewerId && !isGone ? keptRef.current.climbs : NO_CLIMBS;
    const rows: ClimbLaterShelfRow[] = [];
    const climbs = new Map<string, Climb>();
    for (const [index, save] of candidates.entries()) {
      const key = listedKey(save);
      // Until every answer is in, only the rows that will stay: a climb from
      // further down would go again when a newer one is named.
      if (rows.length === SHELF_ROWS || (!settled && index >= SHELF_ROWS && !kept.has(key))) {
        continue;
      }
      const climb = readClimbs.get(key) ?? listedClimbs.get(key) ?? kept.get(key);
      const row = toShelfRow(save, climb, renderBoard);
      if (climb && row) {
        rows.push(row);
        climbs.set(key, climb);
      }
    }
    const isUnnamed = rows.length === 0 && !(settled && missing.length > 0 && answer === 'failed');
    return { shelf: isUnnamed ? null : { rows, total: saves.length }, drawn: climbs };
  }, [answer, canRead, candidates, isGone, listedClimbs, missing, readClimbs, renderBoard, saves, settled, viewerId]);
  useEffect(() => {
    if (viewerId && canRead && (settled || drawn.size > 0)) {
      keptRef.current = { viewerId, climbs: drawn };
    }
  }, [viewerId, canRead, settled, drawn]);
  return shelf;
}
