import { StyleSheet } from 'react-native';
import { spacing } from '../../theme/tokens';

/** The videos need the room, so the words around them stop growing here. */
export const COMPARE_TEXT_SCALE = 1.6;

export const compareStyles = StyleSheet.create({
  /** The segmented control under the title. */
  choice: { paddingHorizontal: spacing[4], paddingTop: spacing[1], paddingBottom: spacing[3] },
});
