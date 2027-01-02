import type { GymGuestWifi, GymGuestWifiPassword } from './guest-wifi-requests';
import type { WifiForm } from './guest-wifi-network';
import type { SaveWifiTrouble } from './guest-wifi-trouble';

// What the staff form holds. It opens from the last read, which can be old, and other staff can save meanwhile. So a
// newer network always gets in: what they haven't touched follows it, and what they have is kept, and they are told.
// Nothing old is saved back over it by accident, least of all a switch that shares the password again.

/**
 * `changed`: the network was saved elsewhere while they were writing. `unreadable` and `unseen`: the saved password
 * didn't come, for good or this once.
 */
export type WifiFormTrouble = SaveWifiTrouble | 'changed' | 'unreadable' | 'unseen';

export type WifiFormState = {
  form: WifiForm;
  /** What is saved, as far as they have seen it. The password is empty until they asked for it. */
  before: WifiForm;
  /** Which save `before` is of. Null: no network was saved. */
  savedAt: string | null;
  /** `before` is from the answer with the password, which was newer than the last read. */
  isAhead: boolean;
  trouble: WifiFormTrouble | null;
};

const versionOf = (network: GymGuestWifi | null): string | null => network?.updatedAt ?? null;

const formOf = (network: GymGuestWifi | null): WifiForm => ({
  ssid: network?.ssid ?? '',
  sharesPassword: network === null || network.passwordAccess === 'SHARED',
  password: '',
  isOpen: network?.passwordAccess === 'OPEN',
});

const isSameForm = (first: WifiForm, second: WifiForm): boolean =>
  first.ssid === second.ssid &&
  first.sharesPassword === second.sharesPassword &&
  (first.sharesPassword ? first.password === second.password : first.isOpen === second.isOpen);

export const isWifiFormChanged = ({ form, before }: WifiFormState): boolean => !isSameForm(form, before);

export function openWifiForm(network: GymGuestWifi | null): WifiFormState {
  const before = formOf(network);
  return { form: before, before, savedAt: versionOf(network), isAhead: false, trouble: null };
}

/** What they touched as they left it, and the rest as it is saved now. */
const keepTouched = ({ form, before }: WifiFormState, saved: WifiForm): WifiForm => ({
  ssid: form.ssid === before.ssid ? saved.ssid : form.ssid,
  sharesPassword: form.sharesPassword === before.sharesPassword ? saved.sharesPassword : form.sharesPassword,
  password: form.password === before.password ? saved.password : form.password,
  isOpen: form.isOpen === before.isOpen ? saved.isOpen : form.isOpen,
});

export const isNewerNetwork = (state: WifiFormState, network: GymGuestWifi | null): boolean =>
  versionOf(network) !== state.savedAt;

/** The network was read again, and somebody had saved it. */
export function takeNetwork(state: WifiFormState, network: GymGuestWifi | null): WifiFormState {
  const saved = formOf(network);
  if (state.isAhead && saved.sharesPassword && saved.ssid === state.before.ssid) {
    // The one that came with the password they are looking at.
    return { ...state, savedAt: versionOf(network), isAhead: false };
  }
  const next = {
    ...state,
    before: saved,
    form: keepTouched(state, saved),
    savedAt: versionOf(network),
    isAhead: false,
  };
  // The switch went off under a password they typed: its field is gone from the screen, so they have to be told.
  const hidesPassword =
    state.form.sharesPassword && !next.form.sharesPassword && state.form.password !== state.before.password;
  if (!isWifiFormChanged(next) && !hidesPassword) {
    return { ...next, trouble: null };
  }
  // After a save that nobody knows about, this can be their own.
  return { ...next, trouble: state.trouble === 'failed' ? 'failed' : 'changed' };
}

/** The saved password, beside the name that it came with. */
export function takePassword(state: WifiFormState, { ssid, password }: GymGuestWifiPassword): WifiFormState {
  const saved: WifiForm = { ssid, password, sharesPassword: true, isOpen: false };
  const isOtherNetwork = ssid !== state.before.ssid;
  const next = { ...state, before: saved, form: keepTouched(state, saved), isAhead: isOtherNetwork };
  return { ...next, trouble: isOtherNetwork && isWifiFormChanged(next) ? 'changed' : null };
}
