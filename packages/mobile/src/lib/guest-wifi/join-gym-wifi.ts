// Getting a climber onto their gym's guest Wi-Fi (docs/product/gym-arrival.md).
// Shows nothing itself. The name and the password pass through and are never
// logged, reported or sent.

import * as Clipboard from 'expo-clipboard';
import { Linking, Platform } from 'react-native';
import {
  canReadCurrentNetwork,
  joinGuest,
  type GuestJoinResult,
  type GuestNetwork,
} from '../../../modules/wifi-join/src/guest';
import { isShownToBeAt } from '../gym-arrival/arrival-store';
import { rememberGymWifi } from '../gym-arrival/gym-wifi-memory';
import { openAppSettings } from '../open-app-settings';
import { getCredentialGeneration } from '../privacy/privacy-cache';

export { canJoinGuest, type GuestJoinResult } from '../../../modules/wifi-join/src/guest';

/** How long an iPhone keeps a copied password. */
export const PASSWORD_COPY_MS = 10 * 60_000;

/**
 * Joins a gym's guest Wi-Fi and, on an iPhone, remembers which gym it is at, so the
 * app knows the gym by it next time. The access point is remembered too, but only when
 * the climber is already proven to be at this gym: a chain's network can be joined
 * from the page of another of its gyms.
 *
 * On `unsupported` and `failed`, and on Android on `declined` as well (a save that
 * failed can read as a No there), offer `copyPasswordAndOpenWifiSettings`. Never rejects.
 */
export async function joinGymWifi({
  userId,
  gymUuid,
  ssid,
  passphrase,
}: GuestNetwork & {
  /** Who is signed in (`useViewerUserId()`). */
  userId: string;
  gymUuid: string;
}): Promise<GuestJoinResult> {
  const credentialGeneration = getCredentialGeneration();
  const { result, accessPoint } = await joinGuest({ ssid, passphrase });
  const isOnIt = (result.outcome === 'joined' || result.outcome === 'already-joined') && result.confirmed;
  if (isOnIt && canReadCurrentNetwork()) {
    const seenHere = isShownToBeAt(userId, gymUuid) ? accessPoint : null;
    rememberGymWifi({ userId, ssid, gymUuid, accessPoint: seenHere }, credentialGeneration);
  }
  return result;
}

export type WifiSettingsHandOff = {
  /** False when the clipboard refused, and when there is no password to copy. */
  copied: boolean;
  /**
   * What opened. iOS has no way to its Wi-Fi page that an app may use, so the
   * climber lands on Boardsesh's own page in Settings and goes back from there.
   */
  opened: 'wifi-settings' | 'app-settings' | null;
};

/**
 * Android 13 and later keep a copy marked sensitive out of the clipboard preview. An
 * iPhone drops it after 10 minutes, and keeps it off the climber's other devices. An
 * app build whose clipboard can do neither copies it all the same. False when the
 * clipboard refused. Never rejects.
 */
export async function copyPassword(passphrase: string): Promise<boolean> {
  try {
    return await Clipboard.setStringAsync(passphrase, {
      android: { isSensitive: true },
      ios: { localOnly: true, expiresAt: new Date(Date.now() + PASSWORD_COPY_MS) },
    });
  } catch {
    return false;
  }
}

/** For a phone that can't join through the app: copies the password, then opens the settings. Never rejects. */
export async function copyPasswordAndOpenWifiSettings(passphrase?: string): Promise<WifiSettingsHandOff> {
  const copied = passphrase ? await copyPassword(passphrase) : false;
  if (Platform.OS === 'android') {
    try {
      await Linking.sendIntent('android.settings.WIFI_SETTINGS');
      return { copied, opened: 'wifi-settings' };
    } catch {
      // The app's own page is in the same Settings app.
    }
  }
  return { copied, opened: (await openAppSettings()) ? 'app-settings' : null };
}
