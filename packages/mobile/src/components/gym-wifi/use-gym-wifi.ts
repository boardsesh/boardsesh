import { useCallback, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  gymWifiJoinFinished,
  gymWifiPasswordCopied,
  type GymWifiJoinOutcome,
  type GymWifiSurface,
} from '@boardsesh/analytics';
import { useIsOffline } from '../../hooks/use-is-offline';
import { track } from '../../lib/analytics';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { useBluetoothConnectedStatus } from '../../lib/ble/bluetooth-status-store';
import { answerWifiRow } from '../../lib/guest-wifi/answered-wifi-rows';
import { askWifiPassword } from '../../lib/guest-wifi/ask-wifi-password';
import type { GymGuestWifi } from '../../lib/guest-wifi/guest-wifi-requests';
import {
  copyPassword,
  copyPasswordAndOpenWifiSettings,
  joinGymWifi,
  type GuestJoinResult,
} from '../../lib/guest-wifi/join-gym-wifi';
import { useConfirm } from '../../providers/dialog-provider';
import { useWifiWords } from './use-wifi-words';

export type WifiNews = { text: string; tone: 'success' | 'info' | 'error' };
/** What goes in the phone's own settings when the app can't join. */
type Credentials = { ssid: string; password: string | null };

const isOnPhone = (result: GuestJoinResult): result is Extract<GuestJoinResult, { confirmed: boolean }> =>
  result.outcome === 'joined' || result.outcome === 'already-joined';

function outcomeOf(result: GuestJoinResult): GymWifiJoinOutcome {
  if (isOnPhone(result)) {
    // Android only says that it keeps the network. It joins by itself from there.
    return result.confirmed ? 'joined' : 'saved';
  }
  return result.outcome;
}

/**
 * Joining a gym's guest Wi-Fi and reading its password, for Home and the gym page. The password is asked for when
 * the climber taps, never before, and lives in this hook's state: no cache, no storage, no event, no error report.
 */
export function useGymWifi({
  network,
  viewerId,
  isStaff = false,
  surface,
  tell,
}: {
  network: GymGuestWifi;
  viewerId: string;
  /** They can share the gym's network (`viewerCanShareGuestWifi`), so the server gives them the password anywhere. */
  isStaff?: boolean;
  surface: GymWifiSurface;
  /** Says how it went. Never with the network's name. */
  tell: (news: WifiNews) => void;
}) {
  const { t: common } = useTranslation('common');
  const words = useWifiWords();
  const confirm = useConfirm();
  const isOffline = useIsOffline();
  const isConnected = useBluetoothConnectedStatus();
  // For the network as it was then: staff can change it while the page is open.
  const [shown, setShown] = useState<{ updatedAt: string; credentials: Credentials } | null>(null);
  const [task, setTask] = useState<'join' | 'show' | null>(null);
  const [isDone, setIsDone] = useState(false);
  // A second tap comes before this is drawn again.
  const isBusy = useRef(false);
  const known = shown?.updatedAt === network.updatedAt ? shown.credentials : null;

  const count = (outcome: GymWifiJoinOutcome) => {
    const event = gymWifiJoinFinished({ surface, outcome });
    track(event.name, event.properties);
  };
  const countCopy = (from: 'button' | 'offer') => {
    const event = gymWifiPasswordCopied({ surface, from });
    track(event.name, event.properties);
  };

  /** One thing at a time, and nothing more once the account has gone. */
  const run = async (next: 'join' | 'show', work: (isCurrent: () => boolean) => Promise<void>) => {
    if (isBusy.current) {
      return;
    }
    isBusy.current = true;
    setTask(next);
    const account = captureAuthCredentialGeneration();
    try {
      await work(() => isAuthCredentialGenerationCurrent(account));
    } finally {
      isBusy.current = false;
      setTask(null);
    }
  };

  /** What to join with, or null once it has been said why there is nothing. */
  const credentials = async (isCurrent: () => boolean): Promise<Credentials | null> => {
    if (network.passwordAccess !== 'SHARED') {
      return { ssid: network.ssid, password: null };
    }
    if (known !== null) {
      return known;
    }
    if (isOffline) {
      tell({ text: words.offline, tone: 'error' });
      return null;
    }
    const answer = await askWifiPassword({ gymUuid: network.gymUuid, isStaff, isConnected });
    if (!isCurrent()) {
      return null;
    }
    if (answer.kind !== 'password') {
      tell({ text: words.troubleWords(answer), tone: 'error' });
      return null;
    }
    return { ssid: answer.network.ssid, password: answer.network.password };
  };

  const offerSettings = async ({ password }: Credentials, isSupported: boolean, isCurrent: () => boolean) => {
    const hasPassword = password !== null;
    const isWanted = await confirm({
      ...words.offerWords({ isSupported, hasPassword }),
      cancelLabel: common('actions.cancel'),
    });
    if (!isWanted || !isCurrent()) {
      return;
    }
    const { copied } = await copyPasswordAndOpenWifiSettings(password ?? undefined);
    if (copied) {
      countCopy('offer');
    } else if (hasPassword) {
      tell({ text: words.copyFailed, tone: 'error' });
    }
  };

  const join = () =>
    run('join', async (isCurrent) => {
      const found = await credentials(isCurrent);
      if (found === null) {
        if (isCurrent()) {
          count('no_password');
        }
        return;
      }
      const result = await joinGymWifi({
        userId: viewerId,
        gymUuid: network.gymUuid,
        ssid: found.ssid,
        passphrase: found.password ?? undefined,
      });
      if (!isCurrent()) {
        return;
      }
      const outcome = outcomeOf(result);
      count(outcome);
      if (outcome === 'joined' || outcome === 'saved') {
        setIsDone(true);
        answerWifiRow(viewerId, network);
        tell({ text: outcome === 'joined' ? words.joined : words.saved, tone: 'success' });
      } else if (outcome !== 'declined' || Platform.OS === 'android') {
        // An iPhone only says declined when the climber did. On Android it can be a save that failed.
        await offerSettings(found, outcome !== 'unsupported', isCurrent);
      }
    });

  const show = () =>
    run('show', async (isCurrent) => {
      const found = await credentials(isCurrent);
      if (found !== null) {
        setShown({ updatedAt: network.updatedAt, credentials: found });
      }
    });

  const copy = async () => {
    const password = known?.password;
    if (!password) {
      return;
    }
    const isCopied = await copyPassword(password);
    if (isCopied) {
      countCopy('button');
    }
    tell(isCopied ? { text: words.copied, tone: 'success' } : { text: words.copyFailed, tone: 'error' });
  };

  const latest = useRef({ join, show, copy });
  latest.current = { join, show, copy };
  return {
    password: known?.password ?? null,
    task,
    /** The phone is on the network, or keeps it. */
    isDone,
    onJoin: useCallback(() => void latest.current.join(), []),
    onShowPassword: useCallback(() => void latest.current.show(), []),
    onCopyPassword: useCallback(() => void latest.current.copy(), []),
  };
}
