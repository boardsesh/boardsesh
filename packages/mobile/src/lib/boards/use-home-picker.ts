import { useContext, useEffect } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { useDrawerHost } from '../../providers/drawer-host-provider';
import { useQueueSessionControls } from '../../providers/queue-provider';
import { useSessionBoardBroadcast } from '../../providers/use-session-board-broadcast';
import { HomePickerContext } from './home-picker-context';
import { readPickerGymRow, type PickerGymRowParams } from './picker-gym-row-params';

/**
 * Home's opening of the picker, recognised by its request for a gym's row, and what a pick in it can reach. "Which
 * board?" asks for a row too, also from Climbs (`ArrivalPickerHost`), and its picks do the same.
 */
export function useHomePicker() {
  const asksForRow = readPickerGymRow(useLocalSearchParams<PickerGymRowParams>()) !== null;
  const openedFromHome = useContext(HomePickerContext);
  useEffect(() => {
    if (openedFromHome && asksForRow) {
      openedFromHome.current = true;
    }
  }, [openedFromHome, asksForRow]);
  const { clearBoardOverride } = useDrawerHost();
  const { sessionId } = useQueueSessionControls();
  const tellCrew = useSessionBoardBroadcast();
  return {
    isFromHome: asksForRow || openedFromHome?.current === true,
    isInSession: sessionId !== null,
    clearBoardOverride,
    tellCrew,
  };
}
