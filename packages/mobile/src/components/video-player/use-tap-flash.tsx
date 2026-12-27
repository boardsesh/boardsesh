import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Icon } from '../Icon';
import { storyColors } from '../story-player/story-palette';
import { BURST_MS, LikeBurst, type BurstPlace } from './LikeBurst';
import { overVideo } from './over-video';

const SHOWN_MS = 400;
type FlashIcon = 'play.fill' | 'pause.fill';
type Mark = { icon: FlashIcon } | { at: BurstPlace };

/**
 * Says what a tap on the footage did, for a moment: played, paused, or liked. One at a time, so the heart of a
 * double tap takes the place of what its first tap said. The study row and the rail say it for longer.
 */
export function useTapFlash() {
  // An object of its own for each tap, so the second of two starts its own moment.
  const [shown, setShown] = useState<Mark | null>(null);
  useEffect(() => {
    if (!shown) {
      return;
    }
    const timer = setTimeout(() => setShown(null), 'at' in shown ? BURST_MS : SHOWN_MS);
    return () => clearTimeout(timer);
  }, [shown]);
  const flash = useCallback((icon: FlashIcon) => setShown({ icon }), []);
  const burst = useCallback((at: BurstPlace) => setShown({ at }), []);
  const clear = useCallback(() => setShown(null), []);
  const mark = () => {
    if (!shown) {
      return null;
    }
    if ('at' in shown) {
      return <LikeBurst at={shown.at} />;
    }
    return (
      <View style={styles.middle} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <View style={[styles.circle, overVideo.circle]}>
          <Icon name={shown.icon} size={36} color={storyColors.progress} maxFontSizeMultiplier={1} />
        </View>
      </View>
    );
  };
  return { flash, burst, clear, mark: mark() };
}

const styles = StyleSheet.create({
  middle: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' },
  circle: { width: 80, height: 80, borderRadius: 40, alignItems: 'center', justifyContent: 'center' },
});
