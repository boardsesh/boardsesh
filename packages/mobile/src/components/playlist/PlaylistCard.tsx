import { PressableSurface } from '../PressableSurface';
import { memo, useCallback, useContext, useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import type { PlaylistMixKind } from '@boardsesh/playlist-covers';
import { Text } from '../Text';
import { hapticLight } from '../../lib/haptics';
import { joinDiscoverMutedLine, type DiscoverMutedLine } from '../../lib/discover/discover-hub-model';
import type { PlaylistCoverRenderProps } from '../../lib/playlists/playlist-cover-board';
import { PlaylistCoverArt, type PlaylistCoverArtSurface } from './PlaylistCoverArt';
import { DiscoverMutedLineText } from './DiscoverMutedLineText';
import {
  PLAYLIST_CARD_ART,
  PLAYLIST_CARD_ART_GAP,
  PLAYLIST_CARD_TEXT_GAP,
  PLAYLIST_CARD_TITLE_LINES,
  playlistCardText,
  playlistCardTitleVariant,
  type PlaylistCardSize,
} from './playlist-card-layout';
import { PlaylistShelfTextContext } from './playlist-card-text-context';

/** The cover surface each card size draws (`@boardsesh/playlist-covers`). */
const CARD_COVER_SURFACE: Record<PlaylistCardSize, PlaylistCoverArtSurface> = { small: 'card104', large: 'card160' };

export type PlaylistCardProps = PlaylistCoverRenderProps & {
  name: string;
  size: PlaylistCardSize;
  /** The cover's key: the playlist's uuid, or `smart:TYPE` for a smart list. */
  coverId: string;
  color?: string;
  icon?: string;
  /** A Boardsesh mix: the cover takes its kind's colour and emoji. */
  mixKind?: PlaylistMixKind | null;
  /** The muted line under the title: grade first, then who made it (or the board). */
  muted: DiscoverMutedLine;
  onPress: () => void;
};

/**
 * A square Discover card: the cover (a colour spine beside the list's first
 * climb, or the colour cover when it has none to draw), a title of up to two
 * lines and the muted line. Nothing is drawn on the art: no pin, no grade pill
 * (#8387). Inside a
 * `PlaylistShelf` the title takes the lines the shelf made room for, and the
 * muted line drops what follows the grade when it would be cut (#8406).
 */
export const PlaylistCard = memo(function PlaylistCard({
  name,
  size,
  coverId,
  color,
  icon,
  mixKind,
  muted,
  onPress,
  ...coverRender
}: PlaylistCardProps) {
  const handlePress = useCallback(() => {
    hapticLight();
    onPress();
  }, [onPress]);

  const shelfText = useContext(PlaylistShelfTextContext);
  const showDetail = useMemo(
    () =>
      shelfText
        ? playlistCardText(size, { title: name, grade: muted.grade, detail: muted.detail }, shelfText.metrics)
            .showDetail
        : size === 'large' || !muted.grade,
    [shelfText, size, name, muted],
  );

  const artSize = PLAYLIST_CARD_ART[size];
  // The screen reader hears the whole line, creator included, even when the card drops it.
  const mutedText = joinDiscoverMutedLine(muted);
  const accessibilityLabel = mutedText ? `${name}, ${mutedText}` : name;

  return (
    <PressableSurface
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={[styles.card, { width: artSize }]}
    >
      <PlaylistCoverArt
        coverId={coverId}
        color={color}
        icon={icon}
        mixKind={mixKind}
        surface={CARD_COVER_SURFACE[size]}
        {...coverRender}
      />
      <View style={styles.text}>
        <Text
          variant={playlistCardTitleVariant(size)}
          emphasized
          numberOfLines={shelfText?.titleLines ?? PLAYLIST_CARD_TITLE_LINES}
        >
          {name}
        </Text>
        <DiscoverMutedLineText line={muted} showDetail={showDetail} />
      </View>
    </PressableSurface>
  );
});

const styles = StyleSheet.create({
  card: { gap: PLAYLIST_CARD_ART_GAP },
  text: { gap: PLAYLIST_CARD_TEXT_GAP },
});
