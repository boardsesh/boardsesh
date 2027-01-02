// A connect on an Android build whose scans need location (android-scan-access.ts).
// Allowed to scan, it scans. Otherwise it goes straight to the address this
// phone knows, else through the picker's own ways to find a board. Shared by the board and Quantum adapters,
// which hand over their connect, their picker and their scan.

import { readAndroidScanBlock, type AndroidScanBlock } from './android-scan-access';
import type { SystemListTarget } from './android-system-list';
import { getBleManager } from './ble-manager';
import { openScanAccessSession } from './scan-access-session';
import type { DiscoveredDevice } from './types';

/** A box this connect may go to without hearing it first. */
export type ScanlessDevice = { deviceId: string; name?: string };

export type ConnectWithoutScanInput<Link> = {
  target: SystemListTarget;
  /**
   * Started from the notification with the app off screen. "While using the
   * app" location does not reach a scan there: Android would run it and deliver
   * nothing. So a remembered box is connected by address even when a scan is
   * allowed, and a scan is only the last resort.
   */
  inBackground: boolean;
  /** The remembered box this connect is for, if this phone knows its address. */
  findKnown: () => Promise<ScanlessDevice | null>;
  connectKnown: (deviceId: string) => Promise<Link>;
  onConnected: (device: ScanlessDevice, link: Link) => void;
  /**
   * The remembered box is unknown or did not answer, so the climber has to
   * pick: bring the picker's list forward. False when nobody can see one (a
   * connect from the notification), which ends it there.
   */
  showPicker: () => boolean;
  /** Put a device the climber picked in Android's list into the picker's list. */
  addDevice: (device: DiscoveredDevice) => void;
  /** Scanning is allowed, already or by now: carry on as any other connect. */
  startScan: () => void;
  onError: (error: Error) => void;
};

function letGo(deviceId: string): void {
  void getBleManager()
    .cancelDeviceConnection(deviceId)
    .catch(() => {});
}

export type PickWithoutScanInput = Pick<ConnectWithoutScanInput<unknown>, 'target' | 'addDevice' | 'startScan'> & {
  block: AndroidScanBlock;
  /** A remembered box did not answer: open Android's list without another tap. */
  opensSystemList: boolean;
};

/** Put the ways to find a board without a scan in the open picker. Returns how to take them away. */
export function pickWithoutScan({ addDevice, startScan, ...session }: PickWithoutScanInput): () => void {
  let ended = false;
  const close = openScanAccessSession({
    ...session,
    onPicked: (device) => {
      if (!ended) {
        addDevice(device);
      }
    },
    onAccess: () => {
      if (!ended) {
        ended = true;
        close();
        startScan();
      }
    },
  });
  return () => {
    ended = true;
    close();
  };
}

/** Returns how to end it. Call that once the connect has its device, was cancelled or failed. */
export function connectWithoutScan<Link>({
  target,
  inBackground,
  findKnown,
  connectKnown,
  onConnected,
  showPicker,
  addDevice,
  startScan,
  onError,
}: ConnectWithoutScanInput<Link>): () => void {
  let ended = false;
  let connectingTo: string | null = null;
  let closeSession: (() => void) | undefined;

  const openPicker = (block: AndroidScanBlock | null, opensSystemList: boolean) => {
    // Only a background connect gets here without a block, and it has no picker.
    if (showPicker() && block) {
      closeSession = pickWithoutScan({ target, block, opensSystemList, addDevice, startScan });
    }
  };

  const run = async () => {
    const block = await readAndroidScanBlock();
    if (ended) {
      return;
    }
    const known = block || inBackground ? await findKnown() : null;
    if (ended) {
      return;
    }
    if (!known) {
      if (block) {
        openPicker(block, false);
      } else {
        startScan();
      }
      return;
    }
    connectingTo = known.deviceId;
    let link: Link;
    try {
      link = await connectKnown(known.deviceId);
    } catch {
      connectingTo = null;
      if (!ended) {
        openPicker(block, true);
      }
      return;
    }
    connectingTo = null;
    if (ended) {
      letGo(known.deviceId);
      return;
    }
    onConnected(known, link);
  };
  run().catch((error: unknown) => onError(error instanceof Error ? error : new Error('Could not look for a board')));

  return () => {
    ended = true;
    closeSession?.();
    if (connectingTo !== null) {
      letGo(connectingTo);
    }
  };
}
