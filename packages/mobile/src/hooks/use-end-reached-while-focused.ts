import { useCallback, useRef } from 'react';
import { useFocusEffect, useNavigation } from 'expo-router';

/**
 * Pages a list only while its screen is focused.
 *
 * Android hides an inactive tab with `display: none` but keeps it mounted, and
 * every row there measures 0pt tall. FlashList then mounts all loaded rows and
 * reports the end after each page, so the list keeps loading behind another tab
 * and native memory climbs with it (#8886). An end reported while hidden is
 * remembered and costs one page when the climber returns.
 *
 * `loadNextPage` must itself ignore a call while a page is in flight or none is
 * left. It is read at call time, so an inline closure is fine.
 */
export function useEndReachedWhileFocused(loadNextPage: () => void): () => void {
  // Not `useIsFocused`: that would re-render the whole list on every tab switch.
  const navigation = useNavigation();
  const latestLoadNextPage = useRef(loadNextPage);
  latestLoadNextPage.current = loadNextPage;
  const endReachedWhileHidden = useRef(false);

  useFocusEffect(
    useCallback(() => {
      if (endReachedWhileHidden.current) {
        endReachedWhileHidden.current = false;
        latestLoadNextPage.current();
      }
    }, []),
  );

  return useCallback(() => {
    if (!navigation.isFocused()) {
      endReachedWhileHidden.current = true;
      return;
    }
    latestLoadNextPage.current();
  }, [navigation]);
}
