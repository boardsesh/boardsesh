import { useCallback, useEffect, useRef } from 'react';
import { useIsFocused, useRouter } from 'expo-router';
import type { UserBoard } from '@boardsesh/shared-schema';
import { useNativeGlass } from '../../hooks/use-native-glass';
import { useTheme } from '../../providers/theme-provider';
import { cancelHalfPicker, requestHalfPicker } from './board-picker-sheet';
import type { BoardReturnTo } from './board-return-to';
import { keepLoadedRowBoards, pickerGymRowParams, type PickerGymRowRequest } from './picker-gym-row-params';

/**
 * Opens the board picker as a half-height sheet on an iPhone (`board-picker-sheet.ts`) and as the modal it always is
 * elsewhere. Everywhere it leads with a gym's boards side by side: `gymRow` says which gym, and which boards first.
 * `loadedBoards` are the ones of these that the caller has already, so that the row waits for nothing.
 *
 * Returns whether it opened one: not while another is on its way, or from a screen that is not in front.
 */
export function useOpenHalfPicker(returnTo: BoardReturnTo) {
  const router = useRouter();
  const { systemColors } = useTheme();
  const background = useNativeGlass() ? 'transparent' : systemColors.background;
  const isFocused = useIsFocused();
  const canOpen = useRef(isFocused);
  canOpen.current = isFocused;
  useEffect(() => {
    if (!isFocused) {
      cancelHalfPicker();
    }
  }, [isFocused]);
  useEffect(() => cancelHalfPicker, []);

  return useCallback(
    (gymRow: PickerGymRowRequest, loadedBoards: readonly UserBoard[] = []): boolean => {
      // The opener stays in reach of a finger while the picker slides over it.
      if (!canOpen.current || !requestHalfPicker({ background })) {
        return false;
      }
      keepLoadedRowBoards(loadedBoards);
      router.push({ pathname: '/boards', params: { returnTo, ...pickerGymRowParams(gymRow) } });
      return true;
    },
    [background, returnTo, router],
  );
}
