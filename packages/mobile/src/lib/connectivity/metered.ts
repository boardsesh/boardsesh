import { useEffect, useState } from 'react';
import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';

/**
 * Mobile data, and on Android any other network the phone counts as costing money, such as a hotspot. Data Saver
 * only holds back apps on those networks, so there is nothing more to ask about it.
 *
 * An iPhone never says it about Wi-Fi, so a hotspot looks like any other Wi-Fi there. Low Data Mode it doesn't
 * tell the app at all: the module that asks about the network has no word for it.
 *
 * No network, and one that is not known yet, count too. While a phone changes from Wi-Fi to mobile data
 * it can be back online for a moment before it says over what, and nothing large may slip out then.
 */
export const isMetered = ({ type, details }: Pick<NetInfoState, 'type' | 'details'>) =>
  type === 'cellular' ||
  type === 'none' ||
  type === 'unknown' ||
  (details !== null && 'isConnectionExpensive' in details && !!details.isConnectionExpensive);

/** True until the phone has said which network it is on. */
export function useIsMetered(): boolean {
  const [isCostly, setCostly] = useState(true);
  useEffect(() => NetInfo.addEventListener((network) => setCostly(isMetered(network))), []);
  return isCostly;
}

/** The same for work that no screen is waiting for. */
export const isMeteredNow = async (): Promise<boolean> => isMetered(await NetInfo.fetch());
