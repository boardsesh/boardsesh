import { useCallback, useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { getAuthToken } from '../lib/auth-store';
import { registerNotificationDevice } from './device-registration';

/** Whether this phone lets the app send pushes. `ask` can still be asked for, `off` only changes in its settings. */
export type PhonePush = 'on' | 'ask' | 'off' | 'hidden';

/** `hidden` in a browser, and when the phone doesn't say. */
export async function readPhonePush(): Promise<PhonePush> {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') {
    return 'hidden';
  }
  try {
    const { status, canAskAgain } = await Notifications.getPermissionsAsync();
    if (status === 'granted') {
      return 'on';
    }
    return canAskAgain ? 'ask' : 'off';
  } catch {
    return 'hidden';
  }
}

/** The same for a page, which looks again when they come back from the phone's settings. */
export function usePhonePush(isEnabled: boolean): { state: PhonePush; ask: () => Promise<void> } {
  const [state, setState] = useState<PhonePush>('hidden');
  // Android before 13 says that it can be asked, and then asks nobody anything.
  const [hasAsked, setHasAsked] = useState(false);
  useEffect(() => {
    if (!isEnabled) {
      return;
    }
    let isHere = true;
    const look = () =>
      void readPhonePush().then((now) => {
        if (isHere) {
          setState(now);
        }
      });
    look();
    const listener = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        look();
      }
    });
    return () => {
      isHere = false;
      listener.remove();
    };
  }, [isEnabled]);
  const ask = useCallback(async () => {
    // Signed out, there is no device to register and the phone asks nothing.
    const isSignedIn = (await getAuthToken().catch(() => null)) !== null;
    await registerNotificationDevice(true);
    setState(await readPhonePush());
    setHasAsked(isSignedIn);
  }, []);
  return { state: state === 'ask' && hasAsked ? 'off' : state, ask };
}
