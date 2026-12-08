import { PressableSurface } from '../PressableSurface';
import { memo, useCallback, useContext, useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import type { PlaylistMixKind } from '@boardsesh/playlist-covers';
import { Text } from '../Text';
import { hapticLight } from '../../lib/haptics';
import { joinDiscoverMutedLine, type DiscoverMutedLine } from '../../lib/discover/discover-hub-model';
import { PlaylistCover } from './PlaylistCover';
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

export type PlaylistCardProps = {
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
 * A square Discover card: the cover, a title of up to two lines and the muted
 * line. Nothing is drawn on the art: no pin, no grade pill (#8387). Inside a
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
      <PlaylistCover coverId={coverId} color={color} icon={icon} mixKind={mixKind} size={artSize} />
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
