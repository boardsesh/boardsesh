import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigation, useRoute } from 'expo-router';
import { useTheme } from '../../providers/theme-provider';
import { halfPickerOptions, heldPickerOptions, pickerSheetOf, rememberPickerSheet } from './board-picker-sheet';

/** Lists to read and scroll, fine at half height. */
const MOVING_SCREENS: ReadonlySet<string> = new Set(['index', 'manage', 'gym/[gym]']);
/**
 * These leave the sheet as it is: lists that are also a step of adding a board, which would take the sheet down between
 * two forms, and redirects that draw nothing.
 */
const NEUTRAL_SCREENS: ReadonlySet<string> = new Set(['add/friend', 'users/search', 'where', 'find-wall']);

/**
 * For the `/boards` layout: its stack's `screenListeners`. With the picker open as the half-height sheet
 * (`board-picker-sheet.ts`), any screen not named above, such as a form, an editor or the gym map, holds the sheet at
 * full height: a drag meant for the screen would move the sheet. Back on a list it moves again. In the modal there is
 * nothing to hold.
 */
export function usePickerSheet() {
  const { key } = useRoute();
  const navigation = useNavigation();
  const { systemColors } = useTheme();
  const [sheet] = useState(() => pickerSheetOf(key));
  useEffect(() => rememberPickerSheet(key, sheet), [key, sheet]);

  const isHeld = useRef(false);
  return useMemo(() => {
    if (!sheet) {
      return undefined;
    }
    return ({ route }: { route: { name: string } }) => ({
      focus: () => {
        const holds = !MOVING_SCREENS.has(route.name);
        if (!NEUTRAL_SCREENS.has(route.name) && holds !== isHeld.current) {
          isHeld.current = holds;
          navigation.setOptions(holds ? heldPickerOptions(systemColors.background) : halfPickerOptions(sheet));
        }
      },
    });
  }, [sheet, navigation, systemColors.background]);
}
