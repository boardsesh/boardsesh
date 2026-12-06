import { PressableSurface } from '../PressableSurface';
import { memo, useCallback } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from '../Text';
import { hapticLight } from '../../lib/haptics';
import { joinDiscoverMutedLine, type DiscoverMutedLine } from '../../lib/discover/discover-hub-model';
import { PlaylistPreviewSquare } from './PlaylistPreviewSquare';
import { DiscoverMutedLineText } from './DiscoverMutedLineText';
import {
  PLAYLIST_CARD_ART,
  PLAYLIST_CARD_ART_GAP,
  PLAYLIST_CARD_TEXT_GAP,
  PLAYLIST_CARD_TITLE_LINES,
  playlistCardTitleVariant,
  type PlaylistCardSize,
} from './playlist-card-layout';

export type PlaylistCardProps = {
  name: string;
  size: PlaylistCardSize;
  color?: string;
  icon?: string;
  /** The playlist's board: without an emoji the cover is this board, tinted in `color`. */
  boardType?: string;
  layoutId?: number | null;
  /** Index into the preview's fallback colour palette. */
  index?: number;
  /** The one muted line under the title: grade first, then who made it (or the board). */
  muted: DiscoverMutedLine;
  onPress: () => void;
};

/**
 * A square Discover card: the cover, a title of up to two lines and one muted
 * line. Nothing is drawn on the art: no pin, no grade pill (#8387).
 */
export const PlaylistCard = memo(function PlaylistCard({
  name,
  size,
  color,
  icon,
  boardType,
  layoutId,
  index = 0,
  muted,
  onPress,
}: PlaylistCardProps) {
  const handlePress = useCallback(() => {
    hapticLight();
    onPress();
  }, [onPress]);

  const artSize = PLAYLIST_CARD_ART[size];
  const mutedText = joinDiscoverMutedLine(muted);
  const accessibilityLabel = mutedText ? `${name}, ${mutedText}` : name;

  return (
    <PressableSurface
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={[styles.card, { width: artSize }]}
    >
      <PlaylistPreviewSquare
        color={color}
        icon={icon}
        index={index}
        size={artSize}
        boardType={boardType}
        layoutId={layoutId}
        emptyCover="board"
      />
      <View style={styles.text}>
        <Text variant={playlistCardTitleVariant(size)} emphasized numberOfLines={PLAYLIST_CARD_TITLE_LINES}>
          {name}
        </Text>
        <DiscoverMutedLineText line={muted} />
      </View>
    </PressableSurface>
  );
});

const styles = StyleSheet.create({
  card: { gap: PLAYLIST_CARD_ART_GAP },
  text: { gap: PLAYLIST_CARD_TEXT_GAP },
});
