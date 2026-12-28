// The action behind `BoardSheetGymLinkContext`: close the board sheet, then push
// the root gym page once the close has settled, the way the spray wall rows
// leave the sheet. A second tap while the sheet closes is ignored, so the page is
// pushed once.

import { useCallback, useRef } from 'react';
import { router } from 'expo-router';
import type { DismissAndWaitResult } from '../../providers/sheet-presentation-provider';
import { gymPageHref } from '../gym-page/gym-page-route';
import type { OpenGymFromBoardSheet } from './board-sheet-gym-link';

export function useOpenGymFromBoardSheet(
  dismissAndWait: () => Promise<DismissAndWaitResult>,
  beforeDismiss: () => void,
): OpenGymFromBoardSheet {
  const openingRef = useRef(false);
  return useCallback(
    (gymUuid: string) => {
      if (openingRef.current) {
        return;
      }
      openingRef.current = true;
      beforeDismiss();
      void dismissAndWait()
        .then((result) => {
          // An aborted close (another sheet took over) leaves the climber where they are.
          if (result.status === 'dismissed') {
            router.push(gymPageHref(gymUuid, 'root'));
          }
        })
        .finally(() => {
          openingRef.current = false;
        });
    },
    [dismissAndWait, beforeDismiss],
  );
}
