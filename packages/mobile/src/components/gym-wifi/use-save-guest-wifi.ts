import { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { gymWifiSaved, type GymWifiAccess } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { reportHandledError } from '../../lib/error-reporting';
import { askWifiPassword } from '../../lib/guest-wifi/ask-wifi-password';
import { wifiFormInput, wifiFormProblem, type WifiForm } from '../../lib/guest-wifi/guest-wifi-network';
import { saveGuestWifi, type GymGuestWifi } from '../../lib/guest-wifi/guest-wifi-requests';
import { saveWifiTrouble, type SaveWifiTrouble } from '../../lib/guest-wifi/guest-wifi-trouble';
import { refreshGuestWifi } from '../../lib/guest-wifi/use-gym-guest-wifi';

/** `unreadable` and `unseen`: the saved password didn't come, for good or this once. */
export type WifiFormTrouble = SaveWifiTrouble | 'unreadable' | 'unseen';

const ACCESS: Record<GymGuestWifi['passwordAccess'], GymWifiAccess> = {
  OPEN: 'open',
  SHARED: 'shared',
  ASK_STAFF: 'ask_staff',
};

/** What is saved now. The password isn't in it: nobody gets that without asking. */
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

/** What staff fill in about the gym's guest network, and saving it. `onSaved` runs once it is. */
export function useSaveGuestWifi(gymUuid: string, network: GymGuestWifi | null, onSaved: () => void) {
  const client = useQueryClient();
  // A read that comes in later doesn't change what they are writing.
  const [before, setBefore] = useState(() => formOf(network));
  const [form, setForm] = useState(before);
  const [trouble, setTrouble] = useState<WifiFormTrouble | null>(null);
  const [task, setTask] = useState<'save' | 'show' | null>(null);
  // A second tap comes before the page is drawn again.
  const isBusy = useRef(false);

  const problem = wifiFormProblem(form);
  const isChanged = !isSameForm(form, before);
  const canSave = isChanged && problem.ssid === null && problem.password === null && task === null;

  const save = async () => {
    if (isBusy.current || !canSave) {
      return;
    }
    isBusy.current = true;
    setTask('save');
    setTrouble(null);
    const account = captureAuthCredentialGeneration();
    const input = wifiFormInput(gymUuid, form);
    let refused: SaveWifiTrouble | null = null;
    try {
      await saveGuestWifi(input);
      const event = gymWifiSaved({ access: ACCESS[input.passwordAccess] });
      track(event.name, event.properties);
    } catch (error) {
      refused = saveWifiTrouble(error);
      if (refused === 'failed') {
        reportHandledError(error, { tags: { source: 'gym-wifi', op: 'save' } });
      }
    }
    // Home and the gym page. Also after a failure: it may be saved, with only the answer lost.
    void refreshGuestWifi(client);
    isBusy.current = false;
    setTask(null);
    if (refused) {
      setTrouble(refused);
    } else if (isAuthCredentialGenerationCurrent(account)) {
      onSaved();
    }
  };

  /** Puts the saved password in its field, so that a new name can be saved with it. */
  const showSaved = async () => {
    if (isBusy.current) {
      return;
    }
    isBusy.current = true;
    setTask('show');
    setTrouble(null);
    const account = captureAuthCredentialGeneration();
    const answer = await askWifiPassword({ gymUuid, isStaff: true, isConnected: false });
    isBusy.current = false;
    setTask(null);
    if (!isAuthCredentialGenerationCurrent(account)) {
      return;
    }
    if (answer.kind === 'password') {
      const { password } = answer.network;
      setBefore((was) => ({ ...was, password }));
      setForm((now) => ({ ...now, password }));
    } else {
      setTrouble(answer.kind === 'unreadable' ? 'unreadable' : 'unseen');
    }
  };

  return {
    form,
    change: useCallback((changes: Partial<WifiForm>) => {
      setForm((now) => ({ ...now, ...changes }));
      setTrouble(null);
    }, []),
    problem,
    trouble,
    task,
    isChanged,
    canSave,
    /** There is a saved password they haven't seen: a change needs it typed again, or shown. */
    hasUnseenPassword: network?.passwordAccess === 'SHARED' && before.password === '' && form.password === '',
    save,
    showSaved,
  };
}
