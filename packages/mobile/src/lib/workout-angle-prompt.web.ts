import type { WorkoutAnglePromptCopy } from './workout-angle-prompt';

export type { WorkoutAnglePromptCopy } from './workout-angle-prompt';

/** The browser's own confirm, since React Native Web draws no `Alert` with buttons. */
export function askToSwitchWorkoutAngle(copy: WorkoutAnglePromptCopy, onSwitch: () => void): void {
  if (typeof window === 'undefined') {
    return;
  }
  if (window.confirm(`${copy.title}\n\n${copy.message}`)) {
    onSwitch();
  }
}
