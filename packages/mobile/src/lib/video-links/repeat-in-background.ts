import { AppState } from 'react-native';
import { scanFraction } from '../attempts/keep-scan-running';
import { sharedWork } from '../background-work/shared-work';
import { compareBackground, foregroundBaseline } from './finish-comparison';
import { describeSkips } from './finish-skips';
import type { FinishMeasurement } from './finish-summary';
import { type FinishBatch, measureFinishes } from './measure-finishes';

// A separate place on the shared card. Ending a test must never end a scan or an upload.
const testWork = sharedWork.source('finish-comparison');
// Expiry can clear the card while Photos or Vision is still unwinding on a previous tester screen.
let comparing = false;
const title = 'Comparing finish checks';
const unavailable = 'Background check unavailable. Try again with the app in front.';
const cancelled = 'Comparison stopped. Keep the phone locked until the check finishes.';
const lockWindowMs = 15_000;

export const canRepeatInBackground = (baseline: FinishMeasurement) =>
  foregroundBaseline(baseline) && testWork.isAvailable();

/**
 * Only an explicit tap in the foreground can start this repeat. The handover and
 * app-state event can arrive in either order. Both must precede the first Photos read.
 */
export async function repeatInBackground(
  batch: FinishBatch,
  baseline: FinishMeasurement,
  job: AbortController,
  progress: (processed: number) => void,
  answers?: readonly boolean[],
): Promise<{ report?: string; note: string }> {
  const { signal } = job;
  const { requested: total } = batch;
  if (
    comparing ||
    signal.aborted ||
    AppState.currentState !== 'active' ||
    !canRepeatInBackground(baseline) ||
    total !== baseline.requested ||
    total !== batch.videos.length ||
    testWork.isOnCard() ||
    testWork.isBeginning()
  ) {
    return { note: unavailable };
  }

  comparing = true;
  let entered = false;
  let note = cancelled;
  let confirmMove: () => void;
  const moved = new Promise<void>((resolve) => {
    confirmMove = resolve;
  });
  const abort = () => {
    // Leave immediately, including while begin is pending. The shared task handles a late grant.
    testWork.end(false);
    confirmMove();
  };
  signal.addEventListener('abort', abort, { once: true });
  const deadline = performance.now() + lockWindowMs;
  const timeOut = () => {
    if (!entered) {
      note = 'Tap Repeat in background and lock your phone within 15 seconds.';
      job.abort();
    }
  };
  const changes = AppState.addEventListener('change', (state) => {
    if (state === 'background') {
      if (!entered && performance.now() >= deadline) {
        timeOut();
        return;
      }
      entered = true;
      confirmMove();
    } else if (entered) {
      job.abort();
    }
  });
  const unsubscribe = testWork.onExpired(() => job.abort());
  const timeout = setTimeout(timeOut, lockWindowMs);

  const inBackground = () => !signal.aborted && AppState.currentState === 'background' && testWork.isOnCard();
  let success = false;
  let ticker: ReturnType<typeof setInterval> | undefined;
  try {
    const accepted = await testWork.begin({ title, subtitle: 'Lock your phone to start' });
    if (signal.aborted) {
      return { note };
    }
    if (!accepted) {
      return { note: unavailable };
    }
    await moved;
    if (!inBackground()) {
      return { note };
    }
    clearTimeout(timeout);
    let checked = 0;
    let started = Date.now();
    const update = () => {
      if (!inBackground()) {
        job.abort();
        return;
      }
      testWork.update({
        title,
        subtitle: `${checked} of ${total} processed`,
        fraction: scanFraction({ checked, total }, Date.now() - started),
      });
    };
    update();
    ticker = setInterval(update, 1000);
    const repeat = await measureFinishes(batch, baseline.group, signal, (count) => {
      checked = count;
      started = Date.now();
      update();
      if (!signal.aborted) {
        progress(count);
      }
    });
    if (!inBackground()) {
      return { note };
    }
    if (repeat.status === 'cooling') {
      return { note: 'Let the phone cool down before trying again.' };
    }
    if (repeat.skipped) {
      return { note: describeSkips(repeat.skipped, repeat.skipCounts) ?? 'Skipped a video.' };
    }
    const report = compareBackground(baseline, repeat, answers);
    if (!report) {
      return { note: 'No comparison. Check every video in the background on the same build.' };
    }
    success = true;
    return { note: '', report };
  } catch {
    return { note: unavailable };
  } finally {
    clearTimeout(timeout);
    if (ticker !== undefined) {
      clearInterval(ticker);
    }
    signal.removeEventListener('abort', abort);
    changes.remove();
    unsubscribe();
    if (!signal.aborted) {
      testWork.end(success);
    }
    comparing = false;
  }
}
