import { memo, useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../../providers/theme-provider';
import { smartPlaylistByType, smartPlaylistCoverId } from '../../../lib/smart-playlists';
import { spacing } from '../../../theme/tokens';
import { Icon } from '../../Icon';
import { PlaylistCoverArt } from '../../playlist/PlaylistCoverArt';
import {
  QUICK_TILE_HEIGHT,
  QuickTile,
  QuickTileGrid,
  QuickTilePlaceholder,
  type QuickTileGridTile,
} from '../../QuickTile';
import { StatusPill } from '../../StatusPill';
import { QUICK_TILE_KEYS, type QuickTileKey, type QuickTileSlot } from './home-quick-tile-slots';

export type HomeQuickTilesProject = {
  name: string;
  /** Formatted for the climber's grade setting; null on an ungraded climb. */
  grade: string | null;
  tries: number;
};

export type HomeQuickTilesViewProps = {
  /** Which places the grid has, and what each draws. A place left out takes no room. */
  slots: Partial<Record<QuickTileKey, QuickTileSlot>>;
  /** The top project, whenever its place draws a tile. */
  project: HomeQuickTilesProject | null;
  /** The climb on its board, 56pt square. */
  projectArt?: ReactNode;
  /** Somebody posted beta for the top project that the climber has not watched (#9628). */
  hasNewBeta?: boolean;
  /** Read in the label, never drawn. Null until the phone knows the saves. */
  climbLaterCount: number | null;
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
  slots,
  project,
  projectArt,
  hasNewBeta = false,
  climbLaterCount,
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

  const projectTile = () => {
    if (!project) {
      return null;
    }
    const newBeta = hasNewBeta ? t('mobile.home.tiles.newBeta') : null;
    return (
      <QuickTile
        art={projectArt}
        title={project.name}
        detail={project.grade}
        // Short, so it fits on the grade's line; the label says "New beta".
        mark={newBeta ? <StatusPill label={t('mobile.home.tiles.newBetaPill')} testID="home-tile-new-beta" /> : null}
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
    );
  };
  const climbLaterTile = () => {
    const title = tCommon('climbLater.title');
    const count = climbLaterCount ? tPlaylists('detail.climbCount', { count: climbLaterCount }) : null;
    return (
      <QuickTile
        art={<SmartListArt preset={CLIMB_LATER} />}
        title={title}
        accessibilityLabel={[title, count].filter(Boolean).join(', ')}
        onPress={onOpenClimbLater}
        testID="home-tile-climb-later"
      />
    );
  };
  const atLevelTile = () => {
    const title = tPlaylists('library.smart.atYourLevel.title');
    return (
      <QuickTile
        art={<SmartListArt preset={AT_LEVEL} />}
        title={title}
        accessibilityLabel={title}
        onPress={onOpenAtLevel}
        testID="home-tile-at-level"
      />
    );
  };
  const videosTile = () => {
    const title = tVideo('yours.title');
    return (
      <QuickTile
        art={<VideosArt />}
        title={title}
        accessibilityLabel={title}
        onPress={onOpenVideos}
        testID="home-tile-your-videos"
      />
    );
  };
  const build: Record<QuickTileKey, () => ReactNode> = {
    topProject: projectTile,
    climbLater: climbLaterTile,
    atLevel: atLevelTile,
    yourVideos: videosTile,
  };

  const tiles: QuickTileGridTile[] = [];
  for (const key of QUICK_TILE_KEYS) {
    const slot = slots[key];
    if (slot) {
      const element = slot === 'tile' ? build[key]() : <QuickTilePlaceholder testID={`home-tile-placeholder-${key}`} />;
      tiles.push({ key, element });
    }
  }

  return tiles.length > 0 ? (
    <QuickTileGrid
      tiles={tiles}
      style={styles.bleed}
      testID="home-quick-tiles"
      fillsLastRow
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

/** The app's teal, so the tile stands in the row of covers as one of them. */
const VideosArt = memo(function VideosArt() {
  const { brandColors } = useTheme();
  const artStyle = useMemo(() => [styles.videosArt, { backgroundColor: brandColors.accent }], [brandColors.accent]);
  return (
    <View style={artStyle}>
      <Icon name="video.fill" size={24} color={brandColors.onAccent} />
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
