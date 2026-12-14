import { Alert } from 'react-native';

export type WorkoutAnglePromptCopy = { title: string; message: string; switchLabel: string; keepLabel: string };

/** Asks before a workout moves the board to a new angle. `onSwitch` runs only on a yes. */
export function askToSwitchWorkoutAngle(copy: WorkoutAnglePromptCopy, onSwitch: () => void): void {
  Alert.alert(copy.title, copy.message, [
    { text: copy.keepLabel, style: 'cancel' },
    { text: copy.switchLabel, onPress: onSwitch },
  ]);
}
