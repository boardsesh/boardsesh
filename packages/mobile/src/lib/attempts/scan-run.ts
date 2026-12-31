// The check of how videos end that runs now, as the rest of the app sees it: how far it is and how it ended. The
// check (`ending-scan-engine.ts`) says it here, so the system's card and the message at the end
// (`keep-scan-running.ts`) need no screen. Numbers only: never a video, a path, a pose or a climb.

/**
 * How far the check is. `isByItself`: an import went on with its check without a tap just before, so the system is not
 * asked for its card (`keep-scan-running.ts`).
 */
export type ScanNow = { checked: number; total: number; isByItself?: true };

/**
 * How it ended. `finished`: it went through every video it was asked to, also those it had to skip. Not when the
 * climber stopped it, the phone got too hot, Vision was interrupted or the app was left without the task.
 */
export type ScanEnd = { finished: boolean; checked: number; likely: number };

const changeListeners = new Set<() => void>();
const endListeners = new Set<(end: ScanEnd) => void>();
let current: { run: symbol; now: ScanNow } | null = null;

const listen = <Listener>(to: Set<Listener>, listener: Listener) => {
  to.add(listener);
  return () => {
    to.delete(listener);
  };
};
const tell = () => changeListeners.forEach((listener) => listener());

export const scanRun = {
  now: (): ScanNow | null => current?.now ?? null,
  subscribe: (listener: () => void) => listen(changeListeners, listener),
  /** Hears every end, before `subscribe` hears that nothing runs. */
  onEnded: (listener: (end: ScanEnd) => void) => listen(endListeners, listener),
  /** A check started. A newer one takes the place of the one before, as on the native side. */
  begin(now: ScanNow): symbol {
    const run = Symbol('scan');
    current = { run, now };
    tell();
    return run;
  },
  progress(run: symbol, now: ScanNow): void {
    if (current?.run !== run || (current.now.checked === now.checked && current.now.total === now.total)) {
      return;
    }
    current = { run, now: { ...current.now, ...now } };
    tell();
  },
  /** A quiet or still starting turn has no token, so it has no end to announce. */
  end(run: symbol | null, end: ScanEnd): void {
    if (current?.run !== run) {
      return;
    }
    current = null;
    endListeners.forEach((listener) => listener(end));
    tell();
  },
};
