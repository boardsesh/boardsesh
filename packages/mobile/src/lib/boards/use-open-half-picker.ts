import { useCallback, useEffect } from 'react';
import { useIsFocused, useRouter } from 'expo-router';
import { useNativeGlass } from '../../hooks/use-native-glass';
import { useTheme } from '../../providers/theme-provider';
import { cancelHalfPicker, requestHalfPicker } from './board-picker-sheet';
import type { BoardReturnTo } from './board-return-to';
import { pickerGymRowParams, type PickerGymRowRequest } from './picker-gym-row-params';

/**
 * Opens the board picker as a half-height sheet on an iPhone (`board-picker-sheet.ts`) and as the modal it always is
 * elsewhere. Everywhere it leads with a gym's boards side by side: `gymRow` says which gym, and which boards first.
 */
export function useOpenHalfPicker(returnTo: BoardReturnTo) {
  const router = useRouter();
  const { systemColors } = useTheme();
  const background = useNativeGlass() ? 'transparent' : systemColors.background;
  const isFocused = useIsFocused();
  useEffect(() => {
    if (!isFocused) {
      cancelHalfPicker();
    }
  }, [isFocused]);
  useEffect(() => cancelHalfPicker, []);

  return useCallback(
    (gymRow: PickerGymRowRequest) => {
      if (requestHalfPicker({ background })) {
        router.push({ pathname: '/boards', params: { returnTo, ...pickerGymRowParams(gymRow) } });
      }
    },
    [background, returnTo, router],
  );
}
