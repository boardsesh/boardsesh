import { useEffect, useRef } from 'react';
import { useIsFocused, useRootNavigationState } from 'expo-router';
import { gymArrivalDismissed, gymArrivalSwitched } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import {
  isPickerOpen,
  nextPickerQuestion,
  pickerAsking,
  wasPickerQuestionShown,
} from '../../lib/boards/picker-question';
import { useOpenHalfPicker } from '../../lib/boards/use-open-half-picker';
import type { ConnectivitySnapshot } from '../../lib/connectivity/connectivity-store';
import { useConnectivityField } from '../../lib/connectivity/use-connectivity';
import { useReadActiveBoard } from '../../lib/graphql/use-active-board';
import { registerArrivalAsker, type ArrivalAskHost, type ArrivalQuestion } from '../../lib/gym-arrival/arrival-actions';
import { dismissAskedArrival, hasPickedThisOpening } from '../../lib/gym-arrival/arrival-store';
import { getCredentialGeneration } from '../../lib/privacy/privacy-cache';
import { useSegmentsInSight } from '../../lib/see-through-screen';

const isOfflineNow = ({ effectiveOffline }: ConnectivitySnapshot) => effectiveOffline;

type Asked = {
  /** What was found when it asked. The finding can be another one by the time the picker closes. */
  arrival: ArrivalQuestion;
  credential: number;
  question: string;
  /** The route that asked. */
  from: string;
  /** The picker it opened, in the root stack. Null until that is there, and for good when the push led nowhere. */
  pickerKey: string | null;
};

/**
 * "Which board?" (docs/product/gym-arrival.md): opens the board picker with the boards the climber can be at, and hears
 * how it went. Home and Climbs each have one, as the picker opens from the screen that is in front.
 *
 * The question stays open for as long as that picker is in the root stack, also under the gym map or under what a link
 * opened. The picker binds the board, goes on to Climbs and settles the visit, as after any pick. Gone without a pick,
 * with the screen that asked in front again, is a no for the visit at that gym, if the boards were ever on screen. Any
 * other screen in front, as when a link took the picker's place, is no answer.
 */
export function ArrivalPickerHost({ host }: { host: ArrivalAskHost }) {
  const openPicker = useOpenHalfPicker('/(tabs)/climbs');
  const readActiveBoard = useReadActiveBoard();
  const isFocused = useIsFocused();
  const route = useSegmentsInSight().join('/');
  // Without a signal the picker lists the boards on this phone, which need not be these. The card has them.
  const isOffline = useConnectivityField(isOfflineNow);
  const now = useRef({ isOffline, route });
  now.current = { isOffline, route };

  const asked = useRef<Asked | null>(null);
  useEffect(() => {
    if (!isFocused) {
      return undefined;
    }
    // Also offline, to say so at once: nobody waits for a screen that is there (`arrivalAskerOf`).
    return registerArrivalAsker(host, (arrival) => {
      const { place, boards } = arrival;
      const question = nextPickerQuestion();
      const leadUuids = boards.map(({ uuid }) => uuid);
      if (now.current.isOffline || !openPicker({ gymUuid: place.gymUuid, leadUuids, question }, boards)) {
        return false;
      }
      const credential = getCredentialGeneration();
      asked.current = { arrival, credential, question, from: now.current.route, pickerKey: null };
      return true;
    });
  }, [host, isFocused, openPicker]);

  const rootState = useRootNavigationState();
  useEffect(() => {
    const open = asked.current;
    if (!open) {
      return;
    }
    open.pickerKey ??= pickerAsking(rootState, open.question);
    if (open.pickerKey === null || isPickerOpen(rootState, open.pickerKey)) {
      return;
    }
    asked.current = null;
    // Signed out meanwhile.
    if (open.credential !== getCredentialGeneration()) {
      return;
    }
    const { arrival } = open;
    const { evidence, boards } = arrival;
    if (hasPickedThisOpening()) {
      const activeUuid = readActiveBoard()?.uuid;
      if (boards.some(({ uuid }) => uuid === activeUuid)) {
        const event = gymArrivalSwitched({ evidence, surface: 'sheet' });
        track(event.name, event.properties);
      }
      return;
    }
    if (route === open.from && wasPickerQuestionShown(open.question) && dismissAskedArrival(arrival)) {
      const event = gymArrivalDismissed({ evidence, surface: 'sheet' });
      track(event.name, event.properties);
    }
  }, [rootState, route, readActiveBoard]);

  return null;
}
