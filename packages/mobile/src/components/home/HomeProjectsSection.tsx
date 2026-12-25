import { memo, useCallback, useMemo, type ComponentProps, type ComponentType } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import type { ClimbProject } from '@boardsesh/profile-stats';
import { ArtRow } from '../ArtRow';
import { ClimbListThumbnail } from '../ClimbListThumbnail';
import { InsetGroupedList } from '../InsetGroupedList';
import { ART_SLOTS } from '../art-slot';
import type { ActivityTick } from '../../db/queries/get-activity-ticks-local';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { track } from '../../lib/analytics';
import { hapticLight } from '../../lib/haptics';
import { openClimbInPlayDrawer } from '../../lib/open-climb-in-play-drawer';
import type { PlaylistBoardConfig } from '../../lib/playlists/board-details-for-playlist';
import { useScopedRouter as useRouter } from '../../lib/routing/scoped-navigation';
import { smartPlaylistHref } from '../../lib/smart-playlists';
import { useDrawerHost } from '../../providers/drawer-host-provider';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius } from '../../theme/tokens';
import { HomeSectionFrame } from './HomeSectionFrame';
import { HomeSeeAllRow } from './HomeSeeAllRow';
import { projectKey, useProjectClimbs, type ProjectClimbView } from './use-project-climbs';
import { NO_PROJECTS, useShownProjects } from './use-shown-projects';

/** Module-level so `ClimbListThumbnail`'s memo can bail. */
const THUMBNAIL_SIZE = ART_SLOTS.large;

type Project = ClimbProject<ActivityTick>;

/**
 * "Back to your projects" (#7691): the climbs the climber tried and has not
 * sent, the latest tried first, one tap from the wall. Same rule as the Projects
 * smart playlist, which See all opens. From the ticks on this phone, so it is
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

  const openProject = useCallback(
    (project: Project, boardConfig: PlaylistBoardConfig) => {
      const { climbUuid, boardType, angle } = project.latest;
      hapticLight();
      track(SHARED_EVENTS.HomeSectionTapped, { section: 'projects', target: 'climb' });
      // The climb's own layout, size and sets, so it never opens on a board guessed from its type.
      openClimbInPlayDrawer(
        {
          kind: 'ref',
          climbUuid,
          boardType,
          layoutId: boardConfig.layoutId,
          angle,
          sizeId: boardConfig.sizeId,
          setIds: boardConfig.setIds.join(','),
        },
        { openPlayDrawer, router },
      );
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
    <HomeProjectsSectionView projects={shown} climbViews={climbViews} onOpenProject={openProject} onOpenAll={openAll} />
  ) : null;
});

type ThumbnailComponent = ComponentType<ComponentProps<typeof ClimbListThumbnail>>;

export const HomeProjectsSectionView = memo(function HomeProjectsSectionView({
  projects,
  climbViews,
  onOpenProject,
  onOpenAll,
  Thumbnail = ClimbListThumbnail,
}: {
  projects: readonly Project[];
  climbViews: ReadonlyMap<string, ProjectClimbView>;
  onOpenProject: (project: Project, boardConfig: PlaylistBoardConfig) => void;
  onOpenAll: () => void;
  /** The stories' own, which reports when its art has painted. */
  Thumbnail?: ThumbnailComponent;
}) {
  const { t } = useTranslation('feed');
  return (
    <HomeSectionFrame title={t('mobile.home.sections.projects.title')} testID="home-section-projects">
      <InsetGroupedList separatorInset="large">
        {projects.map((project) => {
          const key = projectKey(project.latest.boardType, project.latest.climbUuid);
          return (
            <ProjectRow
              key={key}
              project={project}
              view={climbViews.get(key) ?? null}
              onOpen={onOpenProject}
              Thumbnail={Thumbnail}
            />
          );
        })}
        <HomeSeeAllRow
          label={t('mobile.home.sections.projects.seeAll')}
          onPress={onOpenAll}
          testID="home-projects-all"
        />
      </InsetGroupedList>
    </HomeSectionFrame>
  );
});

const ProjectRow = memo(function ProjectRow({
  project,
  view,
  onOpen,
  Thumbnail,
}: {
  project: Project;
  view: ProjectClimbView | null;
  onOpen: (project: Project, boardConfig: PlaylistBoardConfig) => void;
  Thumbnail: ThumbnailComponent;
}) {
  const { t } = useTranslation('feed');
  const { systemColors } = useTheme();
  const { formatGradeByDifficultyId } = useGradeFormat();
  const { latest, tries } = project;
  const boardConfig = view?.boardConfig ?? null;
  const frames = view?.frames ?? null;
  const handlePress = useCallback(() => {
    if (boardConfig) {
      onOpen(project, boardConfig);
    }
  }, [onOpen, project, boardConfig]);
  const placeholderStyle = useMemo(
    () => [styles.placeholder, { backgroundColor: systemColors.tertiaryFill }],
    [systemColors.tertiaryFill],
  );
  const thumbnail = useMemo(
    () =>
      frames && boardConfig ? (
        <Thumbnail
          climbUuid={latest.climbUuid}
          frames={frames}
          boardName={boardConfig.boardName}
          layoutId={boardConfig.layoutId}
          sizeId={boardConfig.sizeId}
          setIds={boardConfig.setIds.join(',')}
          size={THUMBNAIL_SIZE}
        />
      ) : (
        <View style={placeholderStyle} />
      ),
    [Thumbnail, frames, boardConfig, latest.climbUuid, placeholderStyle],
  );

  const name = view?.name ?? t('mobile.home.sections.projects.unknownClimb');
  // The grade leads, so a long line cuts the tries, never the grade.
  const subtitle = [
    latest.difficulty === null ? null : formatGradeByDifficultyId(latest.difficulty, latest.boardType),
    t('mobile.home.sections.projects.tries', { count: tries }),
  ]
    .filter((part): part is string => !!part)
    .join(' · ');
  return (
    <ArtRow
      art={thumbnail}
      artSize="large"
      title={name}
      subtitle={subtitle}
      // Without the climb's board (from the phone or the server) there is no
      // layout to open it on: the row names the project and is not a button.
      accessory={boardConfig ? 'chevron' : undefined}
      onPress={boardConfig ? handlePress : undefined}
      accessibilityLabel={`${name}, ${subtitle}`}
      testID={`home-project-${latest.climbUuid}`}
    />
  );
});

const styles = StyleSheet.create({
  placeholder: {
    width: ART_SLOTS.large.width,
    height: ART_SLOTS.large.height,
    borderRadius: borderRadius.sm,
  },
});
