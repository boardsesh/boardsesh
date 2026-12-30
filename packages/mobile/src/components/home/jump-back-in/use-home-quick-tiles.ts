import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { useClimbLaterCount, useClimbLaterStatus } from '../../../hooks/use-climb-later-saves';
import { useGradeFormat } from '../../../hooks/use-grade-format';
import { track } from '../../../lib/analytics';
import { useArchive } from '../../../lib/attempts/use-archive';
import { useScopedRouter as useRouter } from '../../../lib/routing/scoped-navigation';
import { smartPlaylistHref } from '../../../lib/smart-playlists';
import { useAuth } from '../../../providers/auth-provider';
import { useDrawerHost } from '../../../providers/drawer-host-provider';
import { openAllVideos } from '../../attempts/open-attempts';
import { openProjectClimb } from '../open-project-climb';
import { projectKey, useProjectClimbs } from '../use-project-climbs';
import { NO_PROJECTS, useShownProjects } from '../use-shown-projects';
import type { HomeQuickTilesViewProps } from './HomeQuickTilesView';

type TileTarget = 'topProject' | 'climbLater' | 'atLevel' | 'yourVideos';

const tapped = (target: TileTarget) => track(SHARED_EVENTS.HomeSectionTapped, { section: 'jumpBackIn', target });

/**
 * The quick tiles' reads and taps. Nothing here asks for more than Home and
 * Discover already do: the projects and their climbs are the ones Back to your
 * projects reads, and the Climb later count is the phone's own.
 */
export function useHomeQuickTiles() {
  const router = useRouter();
  const { openPlayDrawer } = useDrawerHost();
  const { t } = useTranslation('feed');
  const { isAuthenticated } = useAuth();
  const { formatGradeByDifficultyId } = useGradeFormat();

  const shown = useShownProjects(true) ?? NO_PROJECTS;
  // The whole shelf, not just the first, so its reads are the shelf's own.
  const climbViews = useProjectClimbs(shown);
  const top = shown[0] ?? null;
  const view = top ? (climbViews.get(projectKey(top.latest.boardType, top.latest.climbUuid)) ?? null) : null;
  const boardConfig = view?.boardConfig ?? null;

  const savedCount = useClimbLaterCount();
  const isCountKnown = useClimbLaterStatus() === 'ready';
  const archive = useArchive();

  // Without the climb's board there is nothing to open, so no tile.
  const project = useMemo<HomeQuickTilesViewProps['project']>(() => {
    if (!top || !boardConfig) {
      return null;
    }
    const { difficulty, boardType } = top.latest;
    return {
      name: view?.name ?? t('mobile.home.sections.projects.unknownClimb'),
      grade: difficulty === null ? null : (formatGradeByDifficultyId(difficulty, boardType) ?? null),
      tries: top.tries,
    };
  }, [top, boardConfig, view?.name, t, formatGradeByDifficultyId]);

  const onOpenProject = useCallback(() => {
    if (top && boardConfig) {
      tapped('topProject');
      openProjectClimb(top, boardConfig, { openPlayDrawer, router });
    }
  }, [top, boardConfig, openPlayDrawer, router]);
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
    showLists: isAuthenticated,
    climbLaterCount: isCountKnown ? savedCount : null,
    showVideos: archive !== null,
    onOpenProject,
    onOpenClimbLater,
    onOpenAtLevel,
    onOpenVideos,
  };
}
