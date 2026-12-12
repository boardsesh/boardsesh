import { memo, useCallback, useMemo, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { PlaylistMixKind } from '@boardsesh/playlist-covers';
import { playlistCoverRenderProps, type PlaylistCoverRender } from '../../lib/playlists/playlist-cover-board';
import { usePlaylistCoverGrade, type PlaylistCoverGradeProps } from '../../lib/playlists/playlist-cover-grade';
import { playlistStampLabel, type PlaylistStampProps } from '../../lib/playlists/playlist-stamp';
import { useCoverCandidate } from '../../lib/playlists/use-cover-candidate';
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
import { gradeCoverAccessibilityLabel, HERO_COVER_HEIGHT, PlaylistCoverArt } from './PlaylistCoverArt';

/** The hero's art: its column wide, 180pt tall (370x180 on a 402pt phone). */
const HERO_ART_HEIGHT = HERO_COVER_HEIGHT;
const PLAY_BUTTON = 44;
/** The title is title 1 (28pt), one line, and shrinks to fit down to 22pt, the shelf titles' size. */
const TITLE_MIN_SCALE = 22 / 28;

export type PlaylistHeroCardProps = PlaylistCoverGradeProps &
  PlaylistStampProps & {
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
    /** The list's first climbs, on their boards, best first: the first that renders goes on the plate. */
    covers: readonly PlaylistCoverRender[];
    onOpen: () => void;
    /** Plays the list from its first climb. Absent hides the button: the tap opens the playlist instead. */
    onPlay?: () => void;
    /** The first climbs are loading after a Play tap. */
    playPending?: boolean;
  };

/**
 * Discover's one Boardsesh pick (#8387): a wide grade cover (the board, the
 * grade range and one of the climbs Play will light, on its grade colours, and
 * the stamp with its save count), then the eyebrow, the title and the muted
 * line beside a 44pt Play. Play sits in the text row, never on the art. A grade
 * cover prints the grades, so the muted line leaves them out. With no grades,
 * the art is the list's colour cover: its gradient and emoji.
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
  stampCreatorName,
  stampCreatorAvatarUrl,
  stampSaveCount,
  ...grade
}: PlaylistHeroCardProps) {
  const { t, i18n } = useTranslation('playlists');
  const { brandColors } = useTheme();
  const coverGrade = usePlaylistCoverGrade(grade);
  const { coverAngle } = grade;
  const caption = useMemo(
    () => (coverGrade && muted.grade ? { grade: null, detail: muted.detail } : muted),
    [coverGrade, muted],
  );
  const accessibilityLabel = useMemo(() => {
    const grades = muted.grade ?? (coverGrade ? gradeCoverAccessibilityLabel(coverGrade, t) : null);
    const stampLabel = playlistStampLabel({ stampCreatorName, stampSaveCount }, t, i18n.language);
    // A Boardsesh list's angle is printed only in the cover's kicker, which the screen reader skips.
    const angle = coverGrade && coverAngle != null ? `${coverAngle}°` : null;
    return [eyebrow, title, joinDiscoverMutedLine({ grade: grades, detail: muted.detail ?? angle }), stampLabel]
      .filter(Boolean)
      .join(', ');
  }, [eyebrow, title, muted, coverGrade, coverAngle, stampCreatorName, stampSaveCount, t, i18n.language]);
  // The cover lays its type and plate out for the art's width, so it waits for it.
  const [artWidth, setArtWidth] = useState(0);
  const handleArtLayout = useCallback((event: LayoutChangeEvent) => {
    const width = Math.round(event.nativeEvent.layout.width);
    setArtWidth((current) => (current === width ? current : width));
  }, []);
  const { render, onRenderError } = useCoverCandidate(covers);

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
        accessibilityLabel={accessibilityLabel}
      >
        <View style={styles.art} onLayout={handleArtLayout}>
          <PlaylistCoverArt
            coverId={coverId}
            color={color}
            icon={icon}
            mixKind={mixKind}
            surface="hero"
            width={artWidth}
            cornerRadius={cardCorners.borderRadius}
            onRenderError={onRenderError}
            stampCreatorName={stampCreatorName}
            stampCreatorAvatarUrl={stampCreatorAvatarUrl}
            stampSaveCount={stampSaveCount}
            {...grade}
            {...playlistCoverRenderProps(render)}
          />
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
          <DiscoverMutedLineText line={caption} variant="subheadline" />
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
  art: { height: HERO_ART_HEIGHT, overflow: 'hidden', ...cardCorners },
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
