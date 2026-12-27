import { StyleSheet, View } from 'react-native';
import type { ReviewClip } from '../../lib/attempts/review';
import type { Archive } from '../../lib/attempts/use-archive';
import { AttemptStill } from './AttemptStill';
import { reviewStill } from './review-still';
import { ReviewWash } from './ReviewWash';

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
        <AttemptStill key={clip.id} archive={archive} ambient attempt={reviewStill(clip)} style={styles.cover} />
      ) : null}
      <ReviewWash />
    </View>
  );
}

const styles = StyleSheet.create({
  cover: { width: '100%', height: '84%', borderRadius: 0 },
});
