import { StyleSheet } from 'react-native';
import { spacing } from '../../theme/tokens';

/** The Line up step has two filmstrips and a video to fit, so its words stop growing here. */
export const STEP_TEXT_SCALE = 1.6;

export const compareStyles = StyleSheet.create({
  /** The segmented control under the title. */
  choice: { paddingHorizontal: spacing[4], paddingTop: spacing[1], paddingBottom: spacing[3] },
});
