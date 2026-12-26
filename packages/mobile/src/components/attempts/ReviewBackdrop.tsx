import { withAlpha } from '@boardsesh/velvet-tokens';
import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';
import type { ReviewClip } from '../../lib/attempts/review';
import type { Archive } from '../../lib/attempts/use-archive';
import { storyColors as colors } from '../story-player/story-palette';
import { AttemptStill } from './AttemptStill';

const tint = [colors.wash, colors.washClear] as const;
const shade = [withAlpha(colors.ground, 0.84), withAlpha(colors.ground, 0.85), colors.ground] as const;

/** Static, low-resolution poster, shared with the strip. Never run a second player
 * for the backdrop. The entire surface is inside the screen's replay mask. */
export function ReviewBackdrop({ archive, clip }: { archive: Archive; clip?: ReviewClip }) {
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={StyleSheet.absoluteFill}
    >
      {clip && !clip.missing ? (
        <AttemptStill
          key={clip.id}
          archive={archive}
          ambient
          attempt={{ ...clip, local: true, coverMs: Math.floor(clip.durationMs / 2) }}
          style={styles.cover}
        />
      ) : null}
      <LinearGradient colors={shade} locations={[0, 0.32, 0.82]} style={StyleSheet.absoluteFill} />
      <LinearGradient colors={tint} style={styles.tint} />
    </View>
  );
}

const styles = StyleSheet.create({
  cover: { width: '100%', height: '84%', borderRadius: 0 },
  tint: { position: 'absolute', left: 0, right: 0, top: 0, height: '64%' },
});
