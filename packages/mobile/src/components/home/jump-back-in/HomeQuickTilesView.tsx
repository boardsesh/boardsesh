import { memo, useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../../providers/theme-provider';
import { smartPlaylistByType, smartPlaylistCoverId } from '../../../lib/smart-playlists';
import { spacing } from '../../../theme/tokens';
import { Icon } from '../../Icon';
import { PlaylistCoverArt } from '../../playlist/PlaylistCoverArt';
import { QUICK_TILE_HEIGHT, QuickTile, QuickTileGrid, type QuickTileGridTile } from '../../QuickTile';
import { StatusPill } from '../../StatusPill';

export type HomeQuickTilesProject = {
  name: string;
  /** Formatted for the climber's grade setting; null on an ungraded climb. */
  grade: string | null;
  tries: number;
};

export type HomeQuickTilesViewProps = {
  /** Null with no project: its tile is left out. */
  project: HomeQuickTilesProject | null;
  /** The climb on its board, 56pt square. */
  projectArt?: ReactNode;
  /** Somebody posted beta for the top project that the climber has not watched (#9628). */
  hasNewBeta?: boolean;
  /** Climb later and At your level are the climber's own lists. */
  showLists: boolean;
  /** Null until the phone knows the saves. */
  climbLaterCount: number | null;
  showVideos: boolean;
  onOpenProject: () => void;
  onOpenClimbLater: () => void;
  onOpenAtLevel: () => void;
  onOpenVideos: () => void;
  /** The text size the columns follow. The system's, unless a story says otherwise. */
  fontScale?: number;
};

const CLIMB_LATER = smartPlaylistByType('CLIMB_LATER');
const AT_LEVEL = smartPlaylistByType('RECOMMENDED_AT_LEVEL');

/** Jump back in's quick tiles (#9611), drawn from props. Quiet on purpose: Climb stays the one filled button. */
export const HomeQuickTilesView = memo(function HomeQuickTilesView({
  project,
  projectArt,
  hasNewBeta = false,
  showLists,
  climbLaterCount,
  showVideos,
  onOpenProject,
  onOpenClimbLater,
  onOpenAtLevel,
  onOpenVideos,
  fontScale,
}: HomeQuickTilesViewProps) {
  const { t } = useTranslation('feed');
  const { t: tPlaylists } = useTranslation('playlists');
  const { t: tCommon } = useTranslation('common');
  const { t: tVideo } = useTranslation('video');

  const tiles: QuickTileGridTile[] = [];
  if (project) {
    const newBeta = hasNewBeta ? t('mobile.home.tiles.newBeta') : null;
    tiles.push({
      key: 'topProject',
      element: (
        <QuickTile
          art={projectArt}
          title={project.name}
          // One line, so the grade always has its own.
          titleLines={newBeta || project.grade ? 1 : 2}
          detail={project.grade}
          mark={newBeta ? <StatusPill label={newBeta} icon="video.fill" testID="home-tile-new-beta" /> : null}
          accessibilityLabel={[
            t('mobile.home.tiles.topProject'),
            project.name,
            project.grade,
            t('mobile.home.sections.projects.tries', { count: project.tries }),
            newBeta,
          ]
            .filter(Boolean)
            .join(', ')}
          onPress={onOpenProject}
          testID="home-tile-top-project"
        />
      ),
    });
  }
  if (showLists) {
    const climbLaterTitle = tCommon('climbLater.title');
    const count = climbLaterCount === null ? null : tPlaylists('detail.climbCount', { count: climbLaterCount });
    const atLevelTitle = tPlaylists('library.smart.atYourLevel.title');
    tiles.push(
      {
        key: 'climbLater',
        element: (
          <QuickTile
            art={<SmartListArt preset={CLIMB_LATER} />}
            title={climbLaterTitle}
            titleLines={count ? 1 : 2}
            detail={count}
            accessibilityLabel={[climbLaterTitle, count].filter(Boolean).join(', ')}
            onPress={onOpenClimbLater}
            testID="home-tile-climb-later"
          />
        ),
      },
      {
        key: 'atLevel',
        element: (
          <QuickTile
            art={<SmartListArt preset={AT_LEVEL} />}
            title={atLevelTitle}
            accessibilityLabel={atLevelTitle}
            onPress={onOpenAtLevel}
            testID="home-tile-at-level"
          />
        ),
      },
    );
  }
  if (showVideos) {
    const videosTitle = tVideo('yours.title');
    tiles.push({
      key: 'yourVideos',
      element: (
        <QuickTile
          art={<VideosArt />}
          title={videosTitle}
          accessibilityLabel={videosTitle}
          onPress={onOpenVideos}
          testID="home-tile-your-videos"
        />
      ),
    });
  }

  return tiles.length > 0 ? (
    <QuickTileGrid
      tiles={tiles}
      style={styles.bleed}
      testID="home-quick-tiles"
      rowTestID="home-quick-tiles-row"
      fontScale={fontScale}
    />
  ) : null;
});

/** A smart list's colour cover, as Discover's tile draws it. */
const SmartListArt = memo(function SmartListArt({ preset }: { preset: ReturnType<typeof smartPlaylistByType> }) {
  return preset ? (
    <PlaylistCoverArt
      coverId={smartPlaylistCoverId(preset.type)}
      color={preset.color}
      icon={preset.icon}
      surface="tile56"
      cornerRadius={0}
    />
  ) : null;
});

const VideosArt = memo(function VideosArt() {
  const { systemColors } = useTheme();
  const artStyle = useMemo(() => [styles.videosArt, { backgroundColor: systemColors.fill }], [systemColors.fill]);
  return (
    <View style={artStyle}>
      <Icon name="video.fill" size={20} color={systemColors.label} />
    </View>
  );
});

const styles = StyleSheet.create({
  // The grid insets itself, as on Discover; the section's column already does.
  bleed: { marginHorizontal: -spacing[4] },
  videosArt: {
    width: QUICK_TILE_HEIGHT,
    height: QUICK_TILE_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
