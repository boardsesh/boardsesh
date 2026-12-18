import type { Platform } from 'react-native';

/**
 * Create a single AbortSignal that fires when either of the two input signals
 * is aborted. This lets us combine a caller-supplied signal with an internal
 * one without losing either. Callers must invoke `dispose` once the guarded
 * work settles — the caller-supplied signal can be long-lived (the
 * AutoSender's lifetime controller), and without the dispose every write
 * would leave one more dangling 'abort' listener on it for the rest of the
 * session.
 */
function mergeAbortSignals(signalA: AbortSignal, signalB: AbortSignal): { signal: AbortSignal; dispose: () => void } {
  const controller = new AbortController();

  const detach = () => {
    signalA.removeEventListener('abort', onAbort);
    signalB.removeEventListener('abort', onAbort);
  };
  const onAbort = () => {
    controller.abort();
    detach();
  };

  if (signalA.aborted || signalB.aborted) {
    controller.abort();
    return { signal: controller.signal, dispose: () => {} };
  }

  signalA.addEventListener('abort', onAbort);
  signalB.addEventListener('abort', onAbort);

  return { signal: controller.signal, dispose: detach };
}

/**
 * Resolve the AbortSignal an adapter write runs under, plus a `dispose` to detach
 * any listeners the merge added.
 *
 * - **Native** (`platformOS !== 'web'`): merge the caller signal with the
 *   per-connection generation controller, so a reconnect (which aborts the
 *   generation controller) cancels this in-flight write.
 * - **Web** (`platformOS === 'web'`): pass the caller signal straight through with
 *   NO generation merge, mirroring the proven Next.js web app. On web a reconnect
 *   swaps in a fresh WebBluetoothAdapter + characteristic and disconnects the old
 *   one, so a stale write fails closed on its own — the merge buys nothing. The
 *   merge was also the one wrapper the working web path never had, sitting on the
 *   exact seam where Expo web relit the FIRST climb (connect() sends it with no
 *   caller signal, bypassing the merge) but risked silently no-op'ing the ones
 *   after (every AutoSender send passes a caller signal through the merge).
 *
 * Exported for testing.
 */
export function resolveWriteSignal(
  callerSignal: AbortSignal | undefined,
  generationSignal: AbortSignal,
  platformOS: typeof Platform.OS,
): { combinedSignal: AbortSignal; dispose: () => void } {
  const mergeGenerationSignal = platformOS !== 'web';
  const merged = callerSignal && mergeGenerationSignal ? mergeAbortSignals(callerSignal, generationSignal) : null;
  return {
    combinedSignal: merged ? merged.signal : (callerSignal ?? generationSignal),
    dispose: merged ? merged.dispose : () => {},
  };
}
