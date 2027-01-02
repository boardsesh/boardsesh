import type { SaveGymGuestWifiInput } from '@boardsesh/graphql/operations/gym-guest-wifi';

// What a Wi-Fi network can be called and its password can be: the server's own rules
// (packages/backend/src/graphql/resolvers/social/gym-guest-wifi/network.ts), so that staff hear it while they type.
// Nothing is trimmed, as a space at the end belongs to a name or a password.

export const WIFI_NAME_MAX_BYTES = 32;
const UNUSABLE_IN_NAME = /[\p{Cc}\p{Cs}]/u;
const HAS_SOMETHING_TO_READ = /[^\s\p{C}\p{Default_Ignorable_Code_Point}]/u;
const PASSPHRASE = /^[\x20-\x7E]{8,63}$/;

/** What staff fill in. `isOpen` only counts while the password isn't shared. */
export type WifiForm = { ssid: string; sharesPassword: boolean; password: string; isOpen: boolean };

export type WifiFormProblem = { ssid: 'empty' | 'tooLong' | 'unusable' | null; password: 'empty' | 'unusable' | null };

/** By code point: an emoji is one, and takes four bytes. Half of one counts as three, as in an encoder. */
export function utf8Bytes(text: string): number {
  let bytes = 0;
  for (const character of text) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint < 0x80) {
      bytes += 1;
    } else if (codePoint < 0x800) {
      bytes += 2;
    } else {
      bytes += codePoint < 0x10000 ? 3 : 4;
    }
  }
  return bytes;
}

function nameProblem(ssid: string): WifiFormProblem['ssid'] {
  if (ssid.length === 0) {
    return 'empty';
  }
  if (utf8Bytes(ssid) > WIFI_NAME_MAX_BYTES) {
    return 'tooLong';
  }
  return UNUSABLE_IN_NAME.test(ssid) || !HAS_SOMETHING_TO_READ.test(ssid) ? 'unusable' : null;
}

function passwordProblem({ sharesPassword, password }: WifiForm): WifiFormProblem['password'] {
  if (!sharesPassword) {
    return null;
  }
  if (password.length === 0) {
    return 'empty';
  }
  return PASSPHRASE.test(password) ? null : 'unusable';
}

export const wifiFormProblem = (form: WifiForm): WifiFormProblem => ({
  ssid: nameProblem(form.ssid),
  password: passwordProblem(form),
});

/** What is sent. A password goes only with SHARED: the server refuses one beside anything else. */
export function wifiFormInput(
  gymUuid: string,
  { ssid, sharesPassword, password, isOpen }: WifiForm,
): SaveGymGuestWifiInput {
  if (sharesPassword) {
    return { gymUuid, ssid, passwordAccess: 'SHARED', password };
  }
  return { gymUuid, ssid, passwordAccess: isOpen ? 'OPEN' : 'ASK_STAFF' };
}
