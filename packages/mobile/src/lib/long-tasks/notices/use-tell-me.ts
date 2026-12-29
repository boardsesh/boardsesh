import { useCallback, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import { usePhonePush } from '../../../notifications/phone-push';
import { hapticSelection } from '../../haptics';
import { openAppSettings } from '../../open-app-settings';
import { longTasks } from '../registry';
import { tellsWhenDone } from './tells-when-done';

/** The first Android that asks before an app may notify. Older ones say they can be asked, and then ask nobody. */
const ANDROID_THAT_ASKS = 33;

const canPhoneAsk = () =>
  Platform.OS === 'ios' || (Platform.OS === 'android' && Number(Platform.Version) >= ANDROID_THAT_ASKS);

/** `ask` brings up the phone's own question. `settings` is for whoever said no: only the phone's settings undo that. */
export type TellMe = { readonly kind: 'ask' | 'settings'; readonly press: () => void };

/** Whether any of these tasks would tell them how it ended. Draws again only when that changes, never on a tick. */
function useWouldTell(ids: readonly string[]): boolean {
  const subscribe = useCallback(
    (listener: () => void) => {
      const leaves = ids.map((id) => longTasks.subscribeTask(id, listener));
      return () => leaves.forEach((leave) => leave());
    },
    [ids],
  );
  const read = () =>
    ids.some((id) => {
      const record = longTasks.get(id);
      return record !== undefined && tellsWhenDone(record);
    });
  return useSyncExternalStore(subscribe, read, read);
}

/**
 * The offer to tell them when these tasks are done. Null when notifications are on, or none of the tasks would send
 * one. Only `press` ever asks the phone. `ids` stays the same array between renders.
 */
export function useTellMe(ids: readonly string[]): TellMe | null {
  const isOffered = useWouldTell(ids) && canPhoneAsk();
  const { state, ask } = usePhonePush(isOffered);
  if (!isOffered || state === 'on' || state === 'hidden') {
    return null;
  }
  return state === 'ask'
    ? {
        kind: 'ask',
        press: () => {
          hapticSelection();
          void ask();
        },
      }
    : { kind: 'settings', press: () => void openAppSettings() };
}
