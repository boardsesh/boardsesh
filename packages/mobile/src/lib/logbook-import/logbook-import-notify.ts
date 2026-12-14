import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { registerNotificationDevice } from '../../notifications/device-registration';

/**
 * The "Tell me when it's in" switch: hidden where this device can't get pushes,
 * `off` until the climber turns it on (which asks for permission), `on` once
 * notifications are allowed. Turning them off again is the system's Settings.
 */
export type NotifyState = 'hidden' | 'off' | 'on';

export async function readNotifyState(): Promise<NotifyState> {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') {
    return 'hidden';
  }
  try {
    const permission = await Notifications.getPermissionsAsync();
    return permission.status === 'granted' ? 'on' : 'off';
  } catch {
    return 'hidden';
  }
}

/** Asks for permission and registers this device for the "your logbook is in" push. */
export async function turnOnNotify(): Promise<NotifyState> {
  const registered = await registerNotificationDevice(true);
  return registered ? 'on' : 'off';
}
