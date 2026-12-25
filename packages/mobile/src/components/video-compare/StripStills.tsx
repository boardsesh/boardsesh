import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Image, type ImageSource } from 'expo-image';
import type { VideoThumbnail } from 'expo-video';
import { storyColors } from '../story-player/story-palette';

export const STRIP_HEIGHT = 56;
const MOST_STILLS = 24;

/** How many stills of this shape fill a strip. */
export const stillsAcross = (width: number, aspect: number) =>
  width > 0 ? Math.min(MOST_STILLS, Math.ceil(width / (STRIP_HEIGHT * aspect))) : 0;

type StripStillsProps = {
  /** The ones that are ready. The rest of the row stays plain until they come. */
  stills: readonly (VideoThumbnail | ImageSource)[];
  count: number;
  flipped?: boolean;
};

/** A whole video as a row of stills. */
export function StripStills({ stills, count, flipped = false }: StripStillsProps) {
  const tiles = useMemo(() => Array.from({ length: count }, (_, index) => index), [count]);
  return (
    <View style={styles.strip}>
      {tiles.map((index) => (
        <Image
          key={index}
          source={stills[index]}
          style={[styles.still, flipped ? styles.flipped : null]}
          contentFit="cover"
          transition={120}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  strip: {
    flex: 1,
    flexDirection: 'row',
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: storyColors.quiet,
  },
  still: { flex: 1 },
  flipped: { transform: [{ scaleX: -1 }] },
});
