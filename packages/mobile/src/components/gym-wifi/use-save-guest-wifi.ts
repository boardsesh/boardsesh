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
import {
  isNewerNetwork,
  isWifiFormChanged,
  openWifiForm,
  takeNetwork,
  takePassword,
  type WifiFormTrouble,
} from '../../lib/guest-wifi/wifi-form-state';

const ACCESS: Record<GymGuestWifi['passwordAccess'], GymWifiAccess> = {
  OPEN: 'open',
  SHARED: 'shared',
  ASK_STAFF: 'ask_staff',
};

/**
 * What staff fill in about the gym's guest network, and saving it. `onSaved` runs once it is. `isChecking`: the network
 * is being read, and until that answers what is here can be old, so nothing is saved.
 */
export function useSaveGuestWifi({
  gymUuid,
  network,
  isChecking,
  onSaved,
}: {
  gymUuid: string;
  network: GymGuestWifi | null;
  isChecking: boolean;
  onSaved: () => void;
}) {
  const client = useQueryClient();
  const [state, setState] = useState(() => openWifiForm(network));
  // Stays at `save` once it is saved: the page is on its way out.
  const [task, setTask] = useState<'save' | 'show' | null>(null);
  // A second tap comes before the page is drawn again.
  const isBusy = useRef(false);
  if (task !== 'save' && isNewerNetwork(state, network)) {
    setState(takeNetwork(state, network));
  }

  const { form, before, trouble } = state;
  const setTrouble = (next: WifiFormTrouble | null) => setState((now) => ({ ...now, trouble: next }));
  const problem = wifiFormProblem(form);
  const isChanged = isWifiFormChanged(state);
  const isReady = isChanged && problem.ssid === null && problem.password === null && task === null;
  const canSave = isReady && !isChecking;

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
    if (refused === null && isAuthCredentialGenerationCurrent(account)) {
      onSaved();
      return;
    }
    isBusy.current = false;
    setTask(null);
    setTrouble(refused);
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
      const { network: shown } = answer;
      setState((now) => takePassword(now, shown));
      if (shown.ssid !== before.ssid) {
        void refreshGuestWifi(client);
      }
    } else {
      setTrouble(answer.kind === 'unreadable' ? 'unreadable' : 'unseen');
    }
  };

  return {
    form,
    change: useCallback((changes: Partial<WifiForm>) => {
      setState((now) => ({ ...now, form: { ...now.form, ...changes }, trouble: null }));
    }, []),
    problem,
    trouble,
    task,
    isChanged,
    canSave,
    /** They could save it, once it is clear that nobody else has. */
    isWaiting: isReady && isChecking,
    /** A password is saved, and saving this deletes it. */
    erasesPassword: before.sharesPassword && state.savedAt !== null && !form.sharesPassword,
    /** There is a saved password they haven't seen: a change needs it typed again, or shown. */
    hasUnseenPassword: network?.passwordAccess === 'SHARED' && before.password === '' && form.password === '',
    save,
    showSaved,
  };
}
