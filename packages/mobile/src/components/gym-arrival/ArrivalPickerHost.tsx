import { useEffect, useRef } from 'react';
import { useIsFocused } from 'expo-router';
import { gymArrivalDismissed, gymArrivalSwitched } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import { useOpenHalfPicker } from '../../lib/boards/use-open-half-picker';
import type { ConnectivitySnapshot } from '../../lib/connectivity/connectivity-store';
import { useConnectivityField } from '../../lib/connectivity/use-connectivity';
import { useReadActiveBoard } from '../../lib/graphql/use-active-board';
import { registerArrivalAsker, type ArrivalAskHost, type ArrivalQuestion } from '../../lib/gym-arrival/arrival-actions';
import { dismissArrival, hasPickedThisOpening } from '../../lib/gym-arrival/arrival-store';
import { getCredentialGeneration } from '../../lib/privacy/privacy-cache';
import { useSegmentsInSight } from '../../lib/see-through-screen';

/** The picker, and every screen pushed in it. */
const PICKER_ROUTE = 'boards';

const isOfflineNow = ({ effectiveOffline }: ConnectivitySnapshot) => effectiveOffline;

type Asked = {
  arrival: ArrivalQuestion;
  credential: number;
  /** The route under the picker. Null until the picker is in front. */
  from: string | null;
};

/**
 * "Which board?" (docs/product/gym-arrival.md): opens the board picker with the boards the climber can be at, and hears
 * how it went. Home and Climbs each have one, as the picker opens from the screen that is in front.
 *
 * The picker binds the board, goes on to Climbs and settles the visit, as after any pick. Back on the screen that asked
 * without a pick is a no for the visit. Any other screen, as when a link took the picker's place, is no answer.
 */
export function ArrivalPickerHost({ host }: { host: ArrivalAskHost }) {
  const openPicker = useOpenHalfPicker('/(tabs)/climbs');
  const readActiveBoard = useReadActiveBoard();
  const isFocused = useIsFocused();
  // Without a signal the picker lists the boards on this phone, which need not be these. The card has them.
  const isOffline = useConnectivityField(isOfflineNow);
  const canAsk = isFocused && !isOffline;

  const asked = useRef<Asked | null>(null);
  useEffect(() => {
    if (!canAsk) {
      return undefined;
    }
    return registerArrivalAsker(host, (arrival) => {
      const { place, boards } = arrival;
      const leadUuids = boards.map(({ uuid }) => uuid);
      if (!openPicker({ gymUuid: place.gymUuid, leadUuids, asks: true }, boards)) {
        return false;
      }
      asked.current = { arrival, credential: getCredentialGeneration(), from: null };
      return true;
    });
  }, [host, canAsk, openPicker]);

  const segments = useSegmentsInSight();
  const route = segments.join('/');
  const isPickerInFront = segments[0] === PICKER_ROUTE;
  const routeUnder = useRef(route);
  useEffect(() => {
    const question = asked.current;
    if (isPickerInFront) {
      if (question) {
        question.from ??= routeUnder.current;
      }
      return;
    }
    routeUnder.current = route;
    if (!question || question.from === null) {
      return;
    }
    asked.current = null;
    // Signed out meanwhile.
    if (question.credential !== getCredentialGeneration()) {
      return;
    }
    const { evidence, boards } = question.arrival;
    if (hasPickedThisOpening()) {
      const activeUuid = readActiveBoard()?.uuid;
      if (boards.some(({ uuid }) => uuid === activeUuid)) {
        const event = gymArrivalSwitched({ evidence, surface: 'sheet' });
        track(event.name, event.properties);
      }
      return;
    }
    if (route === question.from) {
      dismissArrival();
      const event = gymArrivalDismissed({ evidence, surface: 'sheet' });
      track(event.name, event.properties);
    }
  }, [route, isPickerInFront, readActiveBoard]);

  return null;
}
