import { memo, useCallback, useMemo, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import { PLAYLIST_MIX_IDENTITIES, playlistCoverColors, type PlaylistMixKind } from '@boardsesh/playlist-covers';
import type { PlaylistCoverRender } from '../../lib/playlists/playlist-cover-board';
import { ActivityIndicator } from '../ActivityIndicator';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { hapticLight } from '../../lib/haptics';
import { joinDiscoverMutedLine, type DiscoverMutedLine } from '../../lib/discover/discover-hub-model';
import { useTheme } from '../../providers/theme-provider';
import { iosSystemColors } from '../../theme/ios-colors';
import { cardCorners, spacing } from '../../theme/tokens';
import { SHELF_SECTION_GAP } from '../ShelfHeader';
import { DiscoverMutedLineText } from './DiscoverMutedLineText';
import { PlaylistCoverTriptych } from './PlaylistCoverArt';
import { resolvePlaylistEmojiIcon } from './playlist-icon';
import { HERO_RENDER_GAP, HERO_RENDER_HEIGHT, heroRenderSlotWidth } from './playlist-cover-layout';

/** The hero's art (#8387: 370x208 on a 402pt phone). */
export const HERO_ART_HEIGHT = 208;
const PLAY_BUTTON = 44;
/** The emoji on the hero's colour cover, when it has no climb to draw. */
const HERO_FALLBACK_EMOJI = 64;
const GRADIENT_START = { x: 0, y: 0 };
const GRADIENT_END = { x: 1, y: 1 };
/** The title is title 1 (28pt), one line, and shrinks to fit down to 22pt, the shelf titles' size. */
const TITLE_MIN_SCALE = 22 / 28;

export type PlaylistHeroCardProps = {
  /** "Crowd Favorites". */
  title: string;
  /** "Made by Boardsesh", drawn in small capitals above the title. */
  eyebrow: string;
  /** "V3–V7 · 40°". */
  muted: DiscoverMutedLine;
  /** The playlist's uuid: a grey or missing colour takes a palette colour picked by it. */
  coverId: string;
  color?: string;
  /** The playlist's emoji, on the colour cover. A Boardsesh mix shows its kind's instead. */
  icon?: string | null;
  /** The list's kind: the art takes the kind's own colour, as its cards do. */
  mixKind?: PlaylistMixKind | null;
  /** The list's first climbs, on their boards: the first three draw side by side. Empty draws the colour cover. */
  covers: readonly PlaylistCoverRender[];
  onOpen: () => void;
  /** Plays the list from its first climb. Absent hides the button: the tap opens the playlist instead. */
  onPlay?: () => void;
  /** The first climbs are loading after a Play tap. */
  playPending?: boolean;
};

/**
 * Discover's one Boardsesh pick (#8387): the three climbs Play will light, side
 * by side on the list's colour, then the eyebrow, the title and the muted line
 * beside a 44pt Play. Play sits in the text row, never on the art. With no
 * climb to draw, the art is the list's colour cover: its gradient and emoji.
 */
export const PlaylistHeroCard = memo(function PlaylistHeroCard({
  title,
  eyebrow,
  muted,
  coverId,
  color,
  icon,
  mixKind,
  covers,
  onOpen,
  onPlay,
  playPending = false,
}: PlaylistHeroCardProps) {
  const { t } = useTranslation('playlists');
  const { brandColors } = useTheme();
  // The colour tamed as a cover's is (`@boardsesh/playlist-covers`), so the
  // pick never glows brighter than the shelves under it.
  const colors = useMemo(() => playlistCoverColors({ color, playlistId: coverId, mixKind }), [color, coverId, mixKind]);
  const emoji = mixKind ? PLAYLIST_MIX_IDENTITIES[mixKind].emoji : resolvePlaylistEmojiIcon(icon);
  const mutedText = joinDiscoverMutedLine(muted);
  // The three renders share the art's width, so they wait for it.
  const [artWidth, setArtWidth] = useState(0);
  const handleArtLayout = useCallback((event: LayoutChangeEvent) => {
    setArtWidth(Math.round(event.nativeEvent.layout.width));
  }, []);
  const slotWidth = heroRenderSlotWidth(artWidth);
  const fallback = useMemo(
    () => (
      <View style={[StyleSheet.absoluteFill, styles.centre]}>
        <LinearGradient
          colors={colors.gradient}
          start={GRADIENT_START}
          end={GRADIENT_END}
          style={StyleSheet.absoluteFill}
        />
        {emoji ? (
          <Text style={styles.fallbackEmoji} allowFontScaling={false}>
            {emoji}
          </Text>
        ) : (
          <Icon name="tag" size={HERO_FALLBACK_EMOJI * 0.8} color={iosSystemColors.white} maxFontSizeMultiplier={1} />
        )}
      </View>
    ),
    [colors.gradient, emoji],
  );

  const handleOpen = useCallback(() => {
    hapticLight();
    onOpen();
  }, [onOpen]);
  const handlePlay = useCallback(() => {
    hapticLight();
    onPlay?.();
  }, [onPlay]);

  const resolvePlaylistHeroCard = () => {
    if (covers.length === 0) {
      return fallback;
    }
    if (slotWidth > 0) {
      return (
        <PlaylistCoverTriptych
          renders={covers}
          slotWidth={slotWidth}
          slotHeight={HERO_RENDER_HEIGHT}
          gap={HERO_RENDER_GAP}
          ground={colors.ground}
          fallback={fallback}
        />
      );
    }
    return null;
  };
  return (
    <View style={styles.block} testID="discover-hero">
      <PressableSurface
        onPress={handleOpen}
        feedback="opacity"
        accessibilityRole="button"
        accessibilityLabel={[eyebrow, title, mutedText].filter(Boolean).join(', ')}
      >
        <View
          style={[styles.art, { backgroundColor: colors.spine }]}
          onLayout={handleArtLayout}
          accessible={false}
          importantForAccessibility="no-hide-descendants"
        >
          {resolvePlaylistHeroCard()}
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
          <Text variant="title1" emphasized numberOfLines={1} adjustsFontSizeToFit minimumFontScale={TITLE_MIN_SCALE}>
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
  block: { paddingHorizontal: spacing[4], paddingBottom: SHELF_SECTION_GAP },
  art: {
    height: HERO_ART_HEIGHT,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    ...cardCorners,
  },
  centre: { alignItems: 'center', justifyContent: 'center' },
  fallbackEmoji: { fontSize: HERO_FALLBACK_EMOJI, lineHeight: Math.round(HERO_FALLBACK_EMOJI * 1.25) },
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
