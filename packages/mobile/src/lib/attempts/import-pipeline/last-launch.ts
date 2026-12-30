import type { Archive } from '../archive';
import type { StoredRun } from './journal';

/** What the journal of this account said about the last launch. Of another account it says nothing. */
export function createLastLaunch() {
  let left: { archive: Archive; stopped: string | null | undefined; isSettled: boolean } | null = null;
  const mine = () => (left?.archive.current() ? left : null);
  return {
    read(archive: Archive, stored: StoredRun | null) {
      const isStopped = stored?.phase === 'stopped' || stored?.hasStoppedCheck;
      left = { archive, stopped: isStopped && stored ? stored.id : null, isSettled: false };
    },
    /** Its run is back, or there is none to bring back. Also when the journal could not be read. */
    settle(archive: Archive) {
      left = { archive, stopped: left?.archive === archive ? left.stopped : undefined, isSettled: true };
    },
    /** The run that the climber stopped, which is not taken up. Undefined until the journal was read. */
    stopped: () => mine()?.stopped,
    isSettled: () => mine()?.isSettled ?? false,
  };
}
