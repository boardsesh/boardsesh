import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Icon } from '../Icon';
import { storyColors } from '../story-player/story-palette';
import { overVideo } from './over-video';

const SHOWN_MS = 400;
type FlashIcon = 'play.fill' | 'pause.fill';

/** Says what a tap on the footage did, for a moment. The bar has a button that says it for longer. */
export function useTapFlash() {
  // An object of its own for each tap, so the second of two starts its own moment.
  const [shown, setShown] = useState<{ icon: FlashIcon } | null>(null);
  useEffect(() => {
    if (!shown) {
      return;
    }
    const timer = setTimeout(() => setShown(null), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [shown]);
  const flash = useCallback((icon: FlashIcon) => setShown({ icon }), []);
  return {
    flash,
    mark: shown ? (
      <View style={styles.middle} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <View style={[styles.circle, overVideo.circle]}>
          <Icon name={shown.icon} size={36} color={storyColors.progress} maxFontSizeMultiplier={1} />
        </View>
      </View>
    ) : null,
  };
}

const styles = StyleSheet.create({
  middle: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' },
  circle: { width: 80, height: 80, borderRadius: 40, alignItems: 'center', justifyContent: 'center' },
});
