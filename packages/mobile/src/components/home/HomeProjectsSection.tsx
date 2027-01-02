import { memo, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import type { ClimbProject } from '@boardsesh/profile-stats';
import type { ClimbArtThumbnail } from '../ClimbArtCard';
import { logDay } from '../climb-videos/log-words';
import { ShelfSection } from '../ShelfHeader';
import type { ActivityTick } from '../../db/queries/get-activity-ticks-local';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { useToday } from '../../hooks/use-today';
import { track } from '../../lib/analytics';
import { hapticLight } from '../../lib/haptics';
import type { PlaylistBoardConfig } from '../../lib/playlists/board-details-for-playlist';
import { useScopedRouter as useRouter } from '../../lib/routing/scoped-navigation';
import { smartPlaylistHref } from '../../lib/smart-playlists';
import { useDrawerHost } from '../../providers/drawer-host-provider';
import type { HomeCardClimb } from './cards/home-card-climb';
import { HomeCardShelf } from './cards/HomeCardShelf';
import { ProjectCard } from './cards/ProjectCard';
import { openProjectClimb } from './open-project-climb';
import { projectKey, useProjectClimbs, type ProjectClimbView } from './use-project-climbs';
import { NO_PROJECTS, useShownProjects } from './use-shown-projects';

/**
 * The first climbs show whatever is known of them. Further along, one without a board yet is left out: a row of
 * cards that say "Unknown climb" and open nothing helps nobody.
 */
const ALWAYS_SHOWN = 3;

type Project = ClimbProject<ActivityTick>;

/**
 * "Back to your projects" (#7691): the climbs the climber tried and has not
 * sent, the latest tried first, one tap from the wall. Same rule as the Projects
 * smart playlist, which See all opens. Each card says how many tries went in and
 * when the last one was: that is what brings a climber back. From the ticks on this phone, so it is
 * there on a cold start and with no signal, and a send takes its climb off.
 *
 * Names, holds and boards come from the board catalogue on this phone, else
 * the climber's latest attempts on the server (`useProjectClimbs`).
 *
 * Draws nothing at all when there is no project (most climbers log single
 * tries), and nothing while the local read loads, so it never shows as an
 * empty box.
 */
export const HomeProjectsSection = memo(function HomeProjectsSection() {
  const router = useRouter();
  const { openPlayDrawer } = useDrawerHost();
  const shown = useShownProjects(true) ?? NO_PROJECTS;
  const climbViews = useProjectClimbs(shown);
  const today = useToday();

  const openProject = useCallback(
    (project: Project, boardConfig: PlaylistBoardConfig) => {
      hapticLight();
      track(SHARED_EVENTS.HomeSectionTapped, { section: 'projects', target: 'climb' });
      openProjectClimb(project, boardConfig, { openPlayDrawer, router });
    },
    [openPlayDrawer, router],
  );
  const openAll = useCallback(() => {
    hapticLight();
    track(SHARED_EVENTS.HomeSectionTapped, { section: 'projects', target: 'all' });
    // With its anchor, as the playlists shelf opens a smart playlist.
    router.push(smartPlaylistHref('PROJECTS', 'home'), { withAnchor: true });
  }, [router]);

  return shown.length > 0 ? (
    <HomeProjectsSectionView
      projects={shown}
      climbViews={climbViews}
      today={today}
      onOpenProject={openProject}
      onOpenAll={openAll}
    />
  ) : null;
});

export const HomeProjectsSectionView = memo(function HomeProjectsSectionView({
  projects,
  climbViews,
  today,
  onOpenProject,
  onOpenAll,
  Thumbnail,
}: {
  projects: readonly Project[];
  climbViews: ReadonlyMap<string, ProjectClimbView>;
  /** Midnight of the day the cards say "Today" for (`useToday`). */
  today: Date;
  onOpenProject: (project: Project, boardConfig: PlaylistBoardConfig) => void;
  onOpenAll: () => void;
  /** The stories' own, which reports when its art has painted. */
  Thumbnail?: ClimbArtThumbnail;
}) {
  const { t } = useTranslation('feed');
  const title = t('mobile.home.sections.projects.title');
  const seeAll = t('mobile.home.sections.projects.seeAll');
  const action = useMemo(
    () => ({
      label: seeAll,
      onPress: onOpenAll,
      accessibilityLabel: `${seeAll}, ${title}`,
      testID: 'home-projects-all',
    }),
    [seeAll, onOpenAll, title],
  );
  const cards = useProjectCards(projects, climbViews, today);
  const openAt = useCallback(
    (position: number) => {
      const { project, boardConfig } = cards[position] ?? {};
      if (project && boardConfig) {
        onOpenProject(project, boardConfig);
      }
    },
    [cards, onOpenProject],
  );
  const renderCard = useCallback(
    ({ climb, grade, tries, lastTried, boardConfig, accessibilityLabel }: ProjectCardModel, position: number) => (
      <ProjectCard
        climb={climb}
        grade={grade}
        tries={tries}
        lastTried={lastTried}
        isOpenable={boardConfig !== null}
        accessibilityLabel={accessibilityLabel}
        position={position}
        onOpen={openAt}
        testID={`home-project-${climb.climbUuid}`}
        Thumbnail={Thumbnail}
      />
    ),
    [openAt, Thumbnail],
  );
  return (
    <ShelfSection title={title} action={action} testID="home-section-projects">
      <HomeCardShelf items={cards} keyOf={keyOfCard} renderCard={renderCard} />
    </ShelfSection>
  );
});

type ProjectCardModel = {
  key: string;
  project: Project;
  boardConfig: PlaylistBoardConfig | null;
  climb: HomeCardClimb;
  grade: string | null;
  tries: string;
  lastTried: string;
  accessibilityLabel: string;
};
const keyOfCard = ({ key }: ProjectCardModel) => key;

function useProjectCards(
  projects: readonly Project[],
  climbViews: ReadonlyMap<string, ProjectClimbView>,
  today: Date,
): ProjectCardModel[] {
  const { t } = useTranslation('feed');
  const { t: tSession } = useTranslation('session');
  const { formatGradeByDifficultyId } = useGradeFormat();
  return useMemo(
    () =>
      projects.flatMap((project, index) => {
        const { latest } = project;
        const key = projectKey(latest.boardType, latest.climbUuid);
        const view = climbViews.get(key);
        const boardConfig = view?.boardConfig ?? null;
        if (!boardConfig && index >= ALWAYS_SHOWN) {
          return [];
        }
        const name = view?.name ?? t('mobile.home.sections.projects.unknownClimb');
        const difficulty = latest.difficulty ?? view?.difficulty ?? null;
        const grade = difficulty === null ? null : (formatGradeByDifficultyId(difficulty, latest.boardType) ?? null);
        const tries = t('mobile.home.sections.projects.tries', { count: project.tries });
        const lastTried = logDay(latest.climbedAt, today.getTime(), tSession);
        return [
          {
            key,
            project,
            boardConfig,
            climb: {
              climbUuid: latest.climbUuid,
              name,
              frames: view?.frames ?? null,
              board: boardConfig && { ...boardConfig, setIds: boardConfig.setIds.join(',') },
            },
            grade,
            tries,
            lastTried,
            accessibilityLabel: [name, grade, tries, lastTried].filter(Boolean).join(', '),
          },
        ];
      }),
    [projects, climbViews, today, t, tSession, formatGradeByDifficultyId],
  );
}
