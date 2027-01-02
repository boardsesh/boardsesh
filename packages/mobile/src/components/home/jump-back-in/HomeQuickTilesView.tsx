import { memo, useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../../providers/theme-provider';
import type { LastPlaylist } from '../../../lib/playlists/last-playlist-memory';
import { usePlaylistCoverGrade } from '../../../lib/playlists/playlist-cover-grade';
import { smartPlaylistByType, smartPlaylistCoverId } from '../../../lib/smart-playlists';
import { spacing } from '../../../theme/tokens';
import { Icon } from '../../Icon';
import type { IconName } from '../../icon-map';
import { gradeCoverAccessibilityLabel, PlaylistCoverArt } from '../../playlist/PlaylistCoverArt';
import {
  QUICK_TILE_HEIGHT,
  QuickTile,
  QuickTileGrid,
  QuickTilePlaceholder,
  type QuickTileGridTile,
} from '../../QuickTile';
import { QUICK_TILE_KEYS, type QuickTileKey, type QuickTileSlot } from './home-quick-tile-slots';

export type HomeQuickTilesViewProps = {
  /** Which places the grid has, and what each draws. A place left out takes no room. */
  slots: Partial<Record<QuickTileKey, QuickTileSlot>>;
  /** The playlist opened last. Null before the first one: the first place is then the logbook's. */
  playlist: LastPlaylist | null;
  /** Read in the label, never drawn. Null until the phone knows the saves. */
  climbLaterCount: number | null;
  onOpenPlaylist: () => void;
  onOpenLogbook: () => void;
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
  playlist,
  climbLaterCount,
  onOpenPlaylist,
  onOpenLogbook,
  onOpenClimbLater,
  onOpenAtLevel,
  onOpenVideos,
  fontScale,
}: HomeQuickTilesViewProps) {
  const { t: tPlaylists } = useTranslation('playlists');
  const { t: tCommon } = useTranslation('common');
  const { t: tVideo } = useTranslation('video');
  const { t: tYou } = useTranslation('you');

  const lastPlaylistTile = () => {
    if (playlist) {
      return <LastPlaylistTile playlist={playlist} onPress={onOpenPlaylist} />;
    }
    const title = tYou('tabs.logbook');
    return (
      <QuickTile
        art={<LogbookArt />}
        title={title}
        accessibilityLabel={title}
        onPress={onOpenLogbook}
        testID="home-tile-logbook"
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
    lastPlaylist: lastPlaylistTile,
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

/** The cover it has on Discover. Its second line says why it is here. */
const LastPlaylistTile = memo(function LastPlaylistTile({
  playlist: { uuid, name, color, icon, cover },
  onPress,
}: {
  playlist: LastPlaylist;
  onPress: () => void;
}) {
  const { t } = useTranslation('feed');
  const { t: tPlaylists } = useTranslation('playlists');
  const grade = usePlaylistCoverGrade(cover);
  const reason = t('mobile.home.tiles.lastOpened');
  return (
    <QuickTile
      art={<PlaylistCoverArt coverId={uuid} color={color} icon={icon} surface="tile56" cornerRadius={0} {...cover} />}
      title={name}
      detail={reason}
      accessibilityLabel={[name, grade && gradeCoverAccessibilityLabel(grade, tPlaylists), reason]
        .filter(Boolean)
        .join(', ')}
      onPress={onPress}
      testID="home-tile-last-playlist"
    />
  );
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

function GlyphArt({ name, ground, color }: { name: IconName; ground: string; color: string }) {
  const artStyle = useMemo(() => [styles.glyphArt, { backgroundColor: ground }], [ground]);
  return (
    <View style={artStyle}>
      <Icon name={name} size={24} color={color} />
    </View>
  );
}

/** The app's teal, so the tile stands in the row of covers as one of them. */
function VideosArt() {
  const { brandColors } = useTheme();
  return <GlyphArt name="video.fill" ground={brandColors.accent} color={brandColors.onAccent} />;
}

/** The slate the app gives what is behind you. Violet, teal and green are the other tiles'. */
function LogbookArt() {
  const { brandColors } = useTheme();
  return <GlyphArt name="logbook" ground={brandColors.historyFill} color={brandColors.onPrimary} />;
}

const styles = StyleSheet.create({
  // The grid insets itself, as on Discover; the section's column already does.
  bleed: { marginHorizontal: -spacing[4] },
  glyphArt: {
    width: QUICK_TILE_HEIGHT,
    height: QUICK_TILE_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
