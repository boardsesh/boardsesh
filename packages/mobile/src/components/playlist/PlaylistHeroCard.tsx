import { memo, useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator } from '../ActivityIndicator';
import { BoardThumbnail, type BoardThumbnailBoard } from '../boards/BoardThumbnail';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { hapticLight } from '../../lib/haptics';
import { joinDiscoverMutedLine, type DiscoverMutedLine } from '../../lib/discover/discover-hub-model';
import { useTheme } from '../../providers/theme-provider';
import { iosSystemColors } from '../../theme/ios-colors';
import { cardCorners, spacing } from '../../theme/tokens';
import { normalizePlaylistColor, PLAYLIST_COLORS } from './playlist-colors';
import { PlaylistBoardBackdrop } from './PlaylistBoardBackdrop';
import { DiscoverMutedLineText } from './DiscoverMutedLineText';

/** The hero's art (#8387: 370x208 on a 402pt phone). */
export const HERO_ART_HEIGHT = 208;
const PLAY_BUTTON = 44;
/** The board sits inside the art with this much room above and below. */
const BOARD_INSET = spacing[4];
/** Under the wash, so a light board image never shows through as grey. */
const HERO_GROUND = '#141218';

export type PlaylistHeroCardProps = {
  /** "Crowd Favorites". */
  title: string;
  /** "Made by Boardsesh", drawn in small capitals above the title. */
  eyebrow: string;
  /** "V3–V7 · 40°". */
  muted: DiscoverMutedLine;
  color?: string;
  boardType: string;
  layoutId?: number | null;
  /** The board drawn in the middle of the art; null draws only the washed backdrop. */
  board: BoardThumbnailBoard | null;
  onOpen: () => void;
  /** Plays the list from its first climb. Absent hides the button: the tap opens the playlist instead. */
  onPlay?: () => void;
  /** The first climbs are loading after a Play tap. */
  playPending?: boolean;
};

/**
 * Discover's one Boardsesh pick (#8387): the board itself on a washed
 * backdrop, then the eyebrow, the title and the muted line beside a 44pt Play.
 * Play sits in the text row, never on the art.
 */
export const PlaylistHeroCard = memo(function PlaylistHeroCard({
  title,
  eyebrow,
  muted,
  color,
  boardType,
  layoutId,
  board,
  onOpen,
  onPlay,
  playPending = false,
}: PlaylistHeroCardProps) {
  const { t } = useTranslation('playlists');
  const { brandColors } = useTheme();
  const tint = normalizePlaylistColor(color) ?? PLAYLIST_COLORS[0];
  const solidTint = /^#[0-9a-f]{6}$/i.test(tint) ? tint : null;
  const mutedText = joinDiscoverMutedLine(muted);

  const handleOpen = useCallback(() => {
    hapticLight();
    onOpen();
  }, [onOpen]);
  const handlePlay = useCallback(() => {
    hapticLight();
    onPlay?.();
  }, [onPlay]);

  return (
    <View style={styles.block} testID="discover-hero">
      <PressableSurface
        onPress={handleOpen}
        feedback="opacity"
        accessibilityRole="button"
        accessibilityLabel={[eyebrow, title, mutedText].filter(Boolean).join(', ')}
      >
        <View style={[styles.art, { backgroundColor: HERO_GROUND }]}>
          <PlaylistBoardBackdrop boardType={boardType} layoutId={layoutId} blurRadius={30} opacity={0.3} />
          {solidTint ? (
            <LinearGradient
              colors={[`${solidTint}F2`, `${solidTint}40`]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={StyleSheet.absoluteFill}
              pointerEvents="none"
            />
          ) : (
            <View style={[StyleSheet.absoluteFill, { backgroundColor: tint, opacity: 0.6 }]} pointerEvents="none" />
          )}
          {board ? <BoardThumbnail board={board} size={HERO_ART_HEIGHT - BOARD_INSET * 2} /> : null}
        </View>
      </PressableSurface>
      <View style={styles.textRow}>
        <PressableSurface
          onPress={handleOpen}
          feedback="opacity"
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          style={styles.text}
        >
          <Text variant="caption1" emphasized tone="secondary" style={styles.eyebrow} numberOfLines={1}>
            {eyebrow}
          </Text>
          <Text variant="title3" emphasized numberOfLines={1}>
            {title}
          </Text>
          <DiscoverMutedLineText line={muted} variant="subheadline" />
        </PressableSurface>
        {onPlay ? (
          <PressableSurface
            onPress={handlePlay}
            disabled={playPending}
            accessibilityRole="button"
            accessibilityLabel={t('detail.activateAll')}
            accessibilityState={{ busy: playPending }}
            style={[styles.play, { backgroundColor: brandColors.primaryFill }]}
          >
            {playPending ? (
              <ActivityIndicator size="small" color={iosSystemColors.white} />
            ) : (
              <Icon name="play.fill" size={20} color={iosSystemColors.white} />
            )}
          </PressableSurface>
        ) : null}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  block: { paddingHorizontal: spacing[4], paddingBottom: spacing[6] },
  art: {
    height: HERO_ART_HEIGHT,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    ...cardCorners,
  },
  textRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], paddingTop: spacing[3] },
  text: { flex: 1, minWidth: 0, gap: 1 },
  eyebrow: { textTransform: 'uppercase', letterSpacing: 0.6 },
  play: {
    width: PLAY_BUTTON,
    height: PLAY_BUTTON,
    borderRadius: PLAY_BUTTON / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
