// The GATT connect to a board the climber (or the saved target) has already
// chosen: one deadline, one in-budget retry on Android, and the numbers
// analytics reads afterwards. RNBleAdapter owns everything before and after it.

import type { Device } from 'react-native-ble-plx';
import { isRetryableAndroidConnectError, blePlxErrorCodes } from '@boardsesh/ble-protocol';
import { getBleManager } from './ble-manager';
import {
  backgroundSafeDelay,
  connectionTimeoutError,
  remainingNativeTimeoutMs,
  settleBeforeDeadline,
} from './connect-deadline';

const CONNECTION_TIMEOUT_MS = 12_000;
const ANDROID_CONNECT_RETRY_BACKOFF_MS = 500;
// The least connect time attempt two must be left after the backoff. A retry
// squeezed into the last few hundred milliseconds would lose to the deadline,
// swap the first attempt's BleError (and its codes) for a plain timeout, and
// count as a retry that lost without having had a fair try.
const MIN_RETRY_CONNECT_WINDOW_MS = 2_000;

/** A shorter attempt than the climber's own pick gets. */
export type ConnectLimits = { budgetMs: number; retries: boolean };

export class BoardLinkConnector {
  // GATT connect attempts made by the most recent connect, for analytics.
  // Domain is 0/1/2: the adapter is constructed per connect
  // (use-board-bluetooth.ts createBluetoothAdapter), so 0 means the flow never
  // reached the GATT connect at all (board not found, scan error), 1 means a
  // single attempt, and 2 means the retry ran.
  attemptCount = 0;
  // Whether the retry of the most recent connect won the GATT connect. Read on
  // the failure path too, where the thrown error carries no result object: a
  // recovered GATT connect can still fail later at MTU negotiation or service
  // discovery, and `attemptCount === 2` alone can't tell that apart
  // from a retry that lost.
  retrySucceeded = false;
  // The Android GATT status of the failed first attempt that set off the retry
  // (133 or 147), null when Android left the status out, and undefined when no
  // retry ran. For analytics: which handshake failure the retry was spent on.
  firstAttemptCode: number | null | undefined = undefined;

  /**
   * `retriesOnAndroid`: whether a transient first GATT connect failure gets one
   * in-budget retry (see BleAdapterOptions.enableAndroidConnectRetry).
   */
  constructor(private readonly retriesOnAndroid: boolean) {}

  reset(): void {
    this.attemptCount = 0;
    this.retrySucceeded = false;
    this.firstAttemptCode = undefined;
  }

  /** Connect the already-selected peripheral, optionally recovering one known
   * Android GATT handshake failure without rescanning or reopening the picker. */
  async connect(
    selectedDeviceId: string,
    scanStopped: Promise<void>,
    { budgetMs, retries }: ConnectLimits = { budgetMs: CONNECTION_TIMEOUT_MS, retries: this.retriesOnAndroid },
  ): Promise<{ connected: Device; retrySucceeded: boolean }> {
    // Monotonic clock so a mid-connect wall-clock correction cannot stretch or
    // collapse the budget. The deadline arithmetic here relies on Vitest faking
    // `performance.now` alongside the timers — it does by default, so never add
    // an explicit `toFake` list that omits `performance` or the boundary tests
    // silently freeze the clock and pass for the wrong reason.
    const deadlineMs = performance.now() + budgetMs;
    this.reset();

    // Android: let the scan stop before the connect starts. Some Android stacks
    // fail a GATT connect with status 133 while a scan is still running, and the
    // retry below would race the same scan. ble-plx resolves the stop as soon as
    // its native scan subscription is gone. The wait counts against the connect
    // budget, so a stop that never answers ends as the plain timeout instead of
    // a spinner. iOS keeps its fire-and-forget stop.
    if (this.retriesOnAndroid) {
      const scanStop = await settleBeforeDeadline(() => scanStopped, deadlineMs);
      if (scanStop.kind === 'deadline') {
        throw connectionTimeoutError();
      }
    }

    // ble-plx also times each attempt out on a native (RxJava) timer, which
    // keeps running while Android has paused JS timers (#7038): the backstop on
    // a binary without the native delay the JS deadline uses. The JS deadline
    // stays: it is the iOS path's deadline and carries the copy we classify.
    // Attempt one gets the whole budget, as before the retry; attempt two only
    // what is left of it.
    const attemptConnect = (nativeTimeoutMs: number) => {
      this.attemptCount += 1;
      return settleBeforeDeadline(
        () => getBleManager().connectToDevice(selectedDeviceId, { timeout: nativeTimeoutMs }),
        deadlineMs,
      );
    };
    const cancelWithoutWaiting = () => {
      void getBleManager()
        .cancelDeviceConnection(selectedDeviceId)
        .catch(() => {});
    };

    const firstAttempt = await attemptConnect(budgetMs);
    if (firstAttempt.kind === 'deadline') {
      cancelWithoutWaiting();
      throw connectionTimeoutError();
    }
    if (firstAttempt.kind === 'fulfilled') {
      return { connected: firstAttempt.result, retrySucceeded: false };
    }

    const firstError = firstAttempt.error;
    if (!retries || !isRetryableAndroidConnectError(firstError)) {
      throw firstError;
    }

    // Close the failed native GATT handle before retrying. A rejection generally
    // means it was already closed, so it must not block the retry. A hanging
    // cleanup is bounded by the original connect deadline.
    const cleanup = await settleBeforeDeadline(
      () => getBleManager().cancelDeviceConnection(selectedDeviceId),
      deadlineMs,
    );
    if (cleanup.kind === 'deadline') {
      throw firstError;
    }

    // Checked after cleanup, which can eat into the budget. With this much left
    // the backoff always ends before the deadline, so a plain wait is enough.
    if (deadlineMs - performance.now() < ANDROID_CONNECT_RETRY_BACKOFF_MS + MIN_RETRY_CONNECT_WINDOW_MS) {
      throw firstError;
    }
    // Set once the retry is certain to run, so it never describes a retry that
    // the window check above turned down.
    this.firstAttemptCode = blePlxErrorCodes(firstError).androidErrorCode ?? null;
    await backgroundSafeDelay(ANDROID_CONNECT_RETRY_BACKOFF_MS);

    const secondAttempt = await attemptConnect(remainingNativeTimeoutMs(deadlineMs));
    if (secondAttempt.kind === 'deadline') {
      cancelWithoutWaiting();
      throw connectionTimeoutError();
    }
    if (secondAttempt.kind === 'fulfilled') {
      this.retrySucceeded = true;
      return { connected: secondAttempt.result, retrySucceeded: true };
    }

    // No third attempt. Close whatever handle attempt two left behind, whatever
    // it failed with — a non-retryable second error strands one just as readily.
    // Without waiting: we already hold the terminal error, so awaiting a cleanup
    // that may hang would only keep the climber on a spinner before we show it.
    cancelWithoutWaiting();
    throw secondAttempt.error;
  }
}
