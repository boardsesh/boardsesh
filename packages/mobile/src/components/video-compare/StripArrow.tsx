import { useCallback, useEffect, useRef } from 'react';
import { StyleSheet } from 'react-native';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { STRIP_HEIGHT } from './StripStills';

const RUN_EVERY_MS = 90;

/** One small step along a strip of stills. Holding it runs on. */
export function StripArrow({
  icon,
  label,
  by,
  onNudge,
}: {
  icon: 'chevron.left' | 'chevron.right';
  label: string;
  /** In whatever the strip counts in. */
  by: number;
  onNudge: (by: number) => void;
}) {
  const running = useRef<ReturnType<typeof setInterval> | null>(null);
  const stop = useCallback(() => {
    if (running.current) {
      clearInterval(running.current);
      running.current = null;
    }
  }, []);
  useEffect(() => stop, [stop]);
  return (
    <PressableSurface
      onPress={() => onNudge(by)}
      onLongPress={() => {
        stop();
        running.current = setInterval(() => onNudge(by), RUN_EVERY_MS);
      }}
      onPressOut={stop}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={label}
      style={styles.arrow}
    >
      <Icon name={icon} size={22} weight="medium" color={storyColors.label} maxFontSizeMultiplier={1} />
    </PressableSurface>
  );
}

const styles = StyleSheet.create({
  arrow: { width: 44, height: STRIP_HEIGHT, alignItems: 'center', justifyContent: 'center' },
});
