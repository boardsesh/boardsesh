/**
 * ble-plx has one process-wide scan. Only its current owner may stop it.
 *
 * A scan nobody asked for (the board picker's in-range slot, which scans by
 * itself on open) claims the slot as pre-emptible: any other claim or start
 * takes it straight away, so the rest timer's connect, a WLED scan or the
 * advertisement recon never fail as "busy" behind it. The pre-empted owner
 * hears about it through `onPreempted`, synchronously and before the new owner
 * starts its own scan.
 *
 * The scan on app open (lib/gym-arrival) is one rank lower still: nobody is
 * looking at it, so it claims in the `background` and the picker's own scan
 * takes the slot from it as well.
 */
type BleScanOwner = { token: symbol; onPreempted: (() => void) | null; background: boolean };

let owner: BleScanOwner | null = null;

export const currentBleScanOwner = (): symbol | null => owner?.token ?? null;

export type PreemptibleBleScanClaim = {
  preemptible: true;
  /**
   * No screen is waiting on this scan (the one on app open), so another
   * pre-emptible claim, the picker's, takes the slot from it too.
   */
  background?: boolean;
  /**
   * Another scan has taken the slot and is about to start. Stop this owner's
   * own ble-plx scan here (`getBleManager().stopDeviceScan()`): the slot is
   * already the new owner's, so `releaseBleScan` no longer stops it, and
   * ble-plx keeps an old scan's listener alive when a new scan starts over it.
   */
  onPreempted: () => void;
};

function takeSlot(token: symbol, onPreempted: (() => void) | null, background = false): void {
  const previous = owner;
  owner = { token, onPreempted, background };
  if (!previous || previous.token === token || !previous.onPreempted) {
    return;
  }
  try {
    previous.onPreempted();
  } catch {
    // The old owner's cleanup must never stop the new owner's scan.
  }
}

/** Take the slot unconditionally, for a scan the climber asked for. A pre-emptible owner is told. */
export function noteBleScanStarted(token: symbol): void {
  takeSlot(token, null);
}

/**
 * A scan for a connect has started on a radio stack of its own: the iOS native
 * connect, which has its own CBCentralManager. It ends a pre-emptible scan, and
 * while it runs no pre-emptible scan may start. It is not ble-plx's scan, so it
 * never takes the slot from a scan the climber asked for (that owner could then
 * no longer stop its own radio), and any such scan may take the slot from it:
 * the two ran side by side before, and still do.
 */
export function noteNativeBleScanStarted(token: symbol): void {
  if (owner !== null && owner.token !== token && !owner.onPreempted) {
    return;
  }
  takeSlot(token, () => {});
}

/**
 * Take the slot if it is free or held by a pre-emptible owner (which is told).
 * A pre-emptible claim takes a free slot, or a `background` owner's when it is
 * not itself in the background: otherwise two scans nobody asked for never take
 * it from each other.
 */
export function claimBleScan(token: symbol, preemptible?: PreemptibleBleScanClaim): boolean {
  if (owner !== null && owner.token !== token) {
    const yieldsToPreemptible = owner.background && !preemptible?.background;
    if (!owner.onPreempted || (preemptible && !yieldsToPreemptible)) {
      return false;
    }
  }
  takeSlot(token, preemptible?.onPreempted ?? null, preemptible?.background ?? false);
  return true;
}

export function releaseBleScan(token: symbol): boolean {
  if (owner?.token !== token) {
    return false;
  }
  owner = null;
  return true;
}
