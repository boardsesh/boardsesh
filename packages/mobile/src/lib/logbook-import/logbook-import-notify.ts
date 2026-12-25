import { registerNotificationDevice } from '../../notifications/device-registration';
import { readPhonePush } from '../../notifications/phone-push';

/**
 * The "Tell me when it's in" switch: hidden where this device can't get pushes,
 * `off` until the climber turns it on (which asks for permission), `on` once
 * notifications are allowed. Turning them off again is the system's Settings.
 */
export type NotifyState = 'hidden' | 'off' | 'on';

export async function readNotifyState(): Promise<NotifyState> {
  const phone = await readPhonePush();
  return phone === 'ask' ? 'off' : phone;
}

/** Asks for permission and registers this device for the "your logbook is in" push. */
export async function turnOnNotify(): Promise<NotifyState> {
  const registered = await registerNotificationDevice(true);
  return registered ? 'on' : 'off';
}
