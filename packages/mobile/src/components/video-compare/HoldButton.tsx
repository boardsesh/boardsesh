import { useCallback, useEffect, useRef } from 'react';
import { StyleSheet } from 'react-native';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';

const RUN_EVERY_MS = 90;

type HoldButtonProps = { icon: IconName; label: string; onStep: () => void; height?: number; disabled?: boolean };

/** One small step a tap. Holding it runs on. */
export function HoldButton({ icon, label, onStep, height = 44, disabled = false }: HoldButtonProps) {
  const running = useRef<ReturnType<typeof setInterval> | null>(null);
  const stop = useCallback(() => {
    if (running.current) {
      clearInterval(running.current);
      running.current = null;
    }
  }, []);
  useEffect(() => stop, [stop]);
  useEffect(() => {
    // It got to the edge while it was held, and a button that is off never hears the finger leave.
    if (disabled) {
      stop();
    }
  }, [disabled, stop]);
  return (
    <PressableSurface
      onPress={onStep}
      disabled={disabled}
      onLongPress={() => {
        stop();
        running.current = setInterval(onStep, RUN_EVERY_MS);
      }}
      onPressOut={stop}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[styles.button, { height }]}
    >
      <Icon name={icon} size={22} weight="medium" color={storyColors.label} maxFontSizeMultiplier={1} />
    </PressableSurface>
  );
}

const styles = StyleSheet.create({ button: { width: 44, alignItems: 'center', justifyContent: 'center' } });
