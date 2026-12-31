import { useCallback, useEffect, useMemo, useState } from 'react';
import { useIsFocused } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { useClimbLaterCount, useClimbLaterStatus } from '../../../hooks/use-climb-later-saves';
import { useStoredUserId } from '../../../hooks/use-current-user-id';
import { useGradeFormat } from '../../../hooks/use-grade-format';
import { track } from '../../../lib/analytics';
import { useIsAppBackgrounded } from '../../../lib/app-visibility';
import { useArchive } from '../../../lib/attempts/use-archive';
import { rememberedQuickTiles, rememberQuickTiles } from '../../../lib/home-quick-tiles-memory';
import { useScopedRouter as useRouter } from '../../../lib/routing/scoped-navigation';
import { smartPlaylistHref } from '../../../lib/smart-playlists';
import { canCompareVideos } from '../../../lib/video-compare/can-compare';
import { useAuth } from '../../../providers/auth-provider';
import { useDrawerHost } from '../../../providers/drawer-host-provider';
import { openAllVideos } from '../../attempts/open-attempts';
import { useHeldByTouch } from '../home-touch';
import { openProjectClimb } from '../open-project-climb';
import { useBetaWatched, useProjectNewBeta } from '../use-project-beta';
import { projectKey, useProjectClimbs } from '../use-project-climbs';
import { NO_PROJECTS, useShownProjects } from '../use-shown-projects';
import {
  EMPTY_GRID_MEMORY,
  knownQuickTiles,
  nextQuickTileGrid,
  QUICK_TILE_KEYS,
  type QuickTileKey,
  type QuickTileState,
} from './home-quick-tile-slots';
import type { HomeQuickTilesViewProps } from './HomeQuickTilesView';

type TileTarget = 'topProject' | 'climbLater' | 'atLevel' | 'yourVideos';

const tapped = (target: TileTarget) => track(SHARED_EVENTS.HomeSectionTapped, { section: 'jumpBackIn', target });

/**
 * The quick tiles' reads, places and taps.
 *
 * The projects come from the phone's logbook and the Climb later count from its
 * saves. Naming the project's climb reads the board catalogue on this phone.
 * When that does not have it, one query for the climber's latest attempts
 * (`homeProjectAttempts`) can go to the server: the same entry Back to your
 * projects uses. With that section hidden only the top project is looked up, so
 * the other two never cause the call.
 *
 * The project tile's "New beta" mark shares the request of New beta for your
 * projects, and nothing is asked while there is no project tile.
 */
export function useHomeQuickTiles({ projectsShow }: { projectsShow: boolean }) {
  const router = useRouter();
  const { openPlayDrawer } = useDrawerHost();
  const { t } = useTranslation('feed');
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const { userId, isLoading: userLoading } = useStoredUserId(isAuthenticated);
  const { formatGradeByDifficultyId } = useGradeFormat();
  const isFocused = useIsFocused();
  const isBackgrounded = useIsAppBackgrounded();

  const shown = useShownProjects(true);
  // While the shelf shows, all of it, so its reads are the shelf's own.
  const looked = useMemo(() => {
    const projects = shown ?? NO_PROJECTS;
    return projectsShow ? projects : projects.slice(0, 1);
  }, [shown, projectsShow]);
  const climbViews = useProjectClimbs(looked);
  const top = looked[0] ?? null;
  const view = top ? (climbViews.get(projectKey(top.latest.boardType, top.latest.climbUuid)) ?? null) : null;
  const boardConfig = view?.boardConfig ?? null;

  const savedCount = useClimbLaterCount();
  const climbLaterStatus = useClimbLaterStatus();
  const archive = useArchive();

  // Without the climb's board there is nothing to open, so no tile.
  const project = useMemo<HomeQuickTilesViewProps['project']>(() => {
    if (!top || !boardConfig) {
      return null;
    }
    const { boardType } = top.latest;
    const difficulty = top.latest.difficulty ?? view?.difficulty ?? null;
    return {
      name: view?.name ?? t('mobile.home.sections.projects.unknownClimb'),
      grade: difficulty === null ? null : (formatGradeByDifficultyId(difficulty, boardType) ?? null),
      tries: top.tries,
    };
  }, [top, boardConfig, view?.name, view?.difficulty, t, formatGradeByDifficultyId]);

  let account: string | null = null;
  if (!authLoading && !userLoading) {
    account = isAuthenticated ? (userId ?? null) : 'signed-out';
  }
  let projectState: QuickTileState = project ? 'tile' : 'none';
  if (shown === undefined || view?.isResolving) {
    projectState = 'pending';
  }
  let videosState: QuickTileState = archive ? 'tile' : 'none';
  if (!archive && isAuthenticated && canCompareVideos) {
    videosState = 'pending';
  }
  const [memory, setMemory] = useState(EMPTY_GRID_MEMORY);
  const states: Record<QuickTileKey, QuickTileState> = {
    topProject: projectState,
    // Kept while the saves are still being read.
    climbLater: isAuthenticated && climbLaterStatus !== 'unsupported' ? 'tile' : 'none',
    atLevel: isAuthenticated ? 'tile' : 'none',
    yourVideos: videosState,
  };
  if (account === null) {
    // Whose tiles they are isn't known, so neither is which there are.
    QUICK_TILE_KEYS.forEach((key) => (states[key] = 'pending'));
  }
  const isClosingUp = QUICK_TILE_KEYS.some((key) => states[key] === 'none' && memory.slots[key]);
  const isTouched = useHeldByTouch(isClosingUp);
  const remembered = rememberedQuickTiles(account);
  // Coming back to the app is a new visit too, as it is for the crew rings.
  const focused = isFocused && !isBackgrounded;
  const grid = nextQuickTileGrid(memory, { account, focused, states, remembered, isTouched });
  if (grid !== memory) {
    setMemory(grid);
  }
  useEffect(() => {
    if (account !== null) {
      rememberQuickTiles(account, knownQuickTiles(states));
    }
  });

  const newBeta = useProjectNewBeta(grid.slots.topProject === 'tile' ? top : null);
  const rememberBeta = useBetaWatched();

  const onOpenProject = useCallback(() => {
    if (top && boardConfig) {
      tapped('topProject');
      // So the counts are asked again when they watch: the mark goes once all its videos are watched.
      // Without a watch history, opening it is all there is.
      if (newBeta) {
        rememberBeta(newBeta);
      }
      openProjectClimb(top, boardConfig, { openPlayDrawer, router });
    }
  }, [top, boardConfig, newBeta, rememberBeta, openPlayDrawer, router]);
  // With its anchor, as every other way Home opens a smart playlist.
  const onOpenClimbLater = useCallback(() => {
    tapped('climbLater');
    router.push(smartPlaylistHref('CLIMB_LATER', 'home'), { withAnchor: true });
  }, [router]);
  const onOpenAtLevel = useCallback(() => {
    tapped('atLevel');
    router.push(smartPlaylistHref('RECOMMENDED_AT_LEVEL', 'home'), { withAnchor: true });
  }, [router]);
  const onOpenVideos = useCallback(() => {
    if (archive?.current()) {
      tapped('yourVideos');
      openAllVideos(archive.owner);
    }
  }, [archive]);

  return {
    top,
    frames: view?.frames ?? null,
    boardConfig,
    project,
    hasNewBeta: newBeta !== null,
    slots: grid.slots,
    climbLaterCount: climbLaterStatus === 'ready' ? savedCount : null,
    onOpenProject,
    onOpenClimbLater,
    onOpenAtLevel,
    onOpenVideos,
  };
}
