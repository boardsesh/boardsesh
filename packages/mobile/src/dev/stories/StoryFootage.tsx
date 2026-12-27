import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';

/** Which of `useStoryPhotos`, and which part of it, so that two stills of one wall differ. */
type Shot = { photo: number; x: number; y: number; zoom: number };
const SHOTS: readonly Shot[] = [
  { photo: 0, x: 50, y: 50, zoom: 1 },
  { photo: 1, x: 35, y: 40, zoom: 1.2 },
  { photo: 2, x: 60, y: 50, zoom: 1.1 },
  { photo: 0, x: 80, y: 30, zoom: 1.6 },
  { photo: 1, x: 70, y: 70, zoom: 1.5 },
  { photo: 2, x: 20, y: 60, zoom: 1.7 },
];

/** The number of the photo behind a shot, as `onDisplay` says it. */
export const storyPhotoOf = (shot: number) => SHOTS[shot % SHOTS.length].photo;

type StoryFootageProps = {
  photos: readonly string[];
  shot: number;
  /** A still in a list. Footage has its own corners. */
  isRounded?: boolean;
  /** With the number of the photo. */
  onDisplay?: (photo: string) => void;
  onError?: (error: unknown) => void;
};

/** One of the spray wall photos in place of a video, or of a still from it. */
export const StoryFootage = memo(function StoryFootage({
  photos,
  shot,
  isRounded = false,
  onDisplay,
  onError,
}: StoryFootageProps) {
  const { photo, x, y, zoom } = SHOTS[shot % SHOTS.length];
  return (
    <View style={[styles.fill, isRounded ? styles.rounded : null]}>
      <Image
        source={photos[photo]}
        style={[styles.fill, { transform: [{ scale: zoom }], transformOrigin: `${x}% ${y}%` }]}
        contentFit="cover"
        onDisplay={() => onDisplay?.(String(photo))}
        onError={({ error }) => onError?.(new Error(error))}
      />
    </View>
  );
});

/** A strip of stills, each the same moment: a photo has only one. */
export function storyStills(photos: readonly string[], shot: number, aspect = 9 / 16) {
  return function Stills(width: number) {
    const count = width > 0 ? Math.ceil(width / (56 * aspect)) : 0;
    return (
      <View style={styles.strip}>
        {Array.from({ length: count }, (_, index) => (
          <View key={index} style={styles.still}>
            <StoryFootage photos={photos} shot={shot} />
          </View>
        ))}
      </View>
    );
  };
}

const styles = StyleSheet.create({
  fill: { width: '100%', height: '100%', overflow: 'hidden' },
  rounded: { borderRadius: 8 },
  strip: { flex: 1, flexDirection: 'row', borderRadius: 8, overflow: 'hidden' },
  still: { flex: 1 },
});
