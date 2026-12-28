// The phone keeps the app running with one task at a time (`modules/background-work`). Posting videos and checking
// how videos end can both want it, so each is a source with a handle of its own here, and the one task covers
// whatever is at work. Each source still decides by itself when to ask and when it is done
// (`video-post/background-work.ts`, `attempts/keep-scan-running.ts`); this only shares the card.

export type WorkWords = { title: string; subtitle: string };
/** Bytes to send and sent, Android only. `total` is null while it is not known. */
export type Transfer = { total: number | null; sent: number };

/** What the native module offers (`modules/background-work/src/index.ts`). */
export type NativeWork = {
  isAvailable: () => boolean;
  begin: (request: WorkWords & { channel?: string; transfer?: Transfer }) => Promise<boolean>;
  update: (card: { fraction: number; transfer?: Transfer } & Partial<WorkWords>) => void;
  end: (succeeded: boolean) => void;
  onExpired: (listener: () => void) => () => void;
};

/** One source's way to the shared task. The same calls as the module, so a source can't tell them apart. */
export type WorkHandle = {
  isAvailable: () => boolean;
  /** True once the task runs with this source on its card. */
  begin: (request: WorkWords & { channel?: string; transfer?: Transfer }) => Promise<boolean>;
  update: (card: { fraction: number; transfer?: Transfer } & WorkWords) => void;
  /** This source is done. The task ends with the last one. */
  end: (succeeded: boolean) => void;
  /** The system or the climber stopped the task while this source was on its card. */
  onExpired: (listener: () => void) => () => void;
};

type Card = WorkWords & { fraction: number; transfer?: Transfer };

/** One source alone says what it says. Two or more: the title of the one that asked first, and each line. */
export function mergedWords(cards: readonly Card[]): WorkWords {
  const [first] = cards;
  if (!first) {
    return { title: '', subtitle: '' };
  }
  return { title: first.title, subtitle: cards.map(({ subtitle }) => subtitle).join(' · ') };
}

/** The mean of the sources. The system's card never goes back, so a source that joins only holds it still. */
export const mergedFraction = (cards: readonly Card[]): number =>
  cards.length === 0 ? 0 : cards.reduce((sum, { fraction }) => sum + fraction, 0) / cards.length;

/** The bytes of every source that sends any. Unknown while one of them doesn't know. */
export function mergedTransfer(cards: readonly Card[]): Transfer | undefined {
  const sending = cards.flatMap(({ transfer }) => (transfer ? [transfer] : []));
  if (sending.length === 0) {
    return undefined;
  }
  const total = sending.some(({ total: bytes }) => bytes === null)
    ? null
    : sending.reduce((sum, { total: bytes }) => sum + (bytes ?? 0), 0);
  return { total, sent: sending.reduce((sum, { sent }) => sum + sent, 0) };
}

export function shareWork(native: NativeWork) {
  /** The sources on the card, in the order they asked. */
  const cards = new Map<string, Card>();
  const expiredListeners = new Map<string, Set<() => void>>();
  let phase: 'idle' | 'starting' | 'running' = 'idle';
  let starting: Promise<boolean> | null = null;
  /** A source that ended since the task began said it was not done. */
  let anyFailed = false;
  /** Read through a call: an await can change it. */
  const isRunning = () => phase === 'running';

  const card = () => {
    const all = [...cards.values()];
    return { fraction: mergedFraction(all), transfer: mergedTransfer(all), ...mergedWords(all) };
  };
  const show = () => {
    if (phase === 'running' && cards.size > 0) {
      native.update(card());
    }
  };
  const endTask = () => {
    phase = 'idle';
    native.end(!anyFailed);
  };

  const startTask = (channel: string | undefined) => {
    phase = 'starting';
    anyFailed = false;
    const { title, subtitle, transfer } = card();
    const asked = native.begin({ title, subtitle, channel, transfer }).then(
      (isBegun) => isBegun,
      () => false,
    );
    starting = asked;
    void asked.then((isBegun) => {
      starting = null;
      if (!isBegun) {
        phase = 'idle';
        cards.clear();
        return;
      }
      phase = 'running';
      // Every source left before the system handed it over: nothing to keep running.
      if (cards.size === 0) {
        endTask();
      } else {
        show();
      }
    });
    return asked;
  };

  native.onExpired(() => {
    const told = [...cards.keys()];
    phase = 'idle';
    cards.clear();
    told.forEach((name) => expiredListeners.get(name)?.forEach((listener) => listener()));
  });

  return {
    source(name: string): WorkHandle {
      return {
        isAvailable: native.isAvailable,
        async begin({ title, subtitle, channel, transfer }) {
          cards.set(name, { title, subtitle, transfer, fraction: cards.get(name)?.fraction ?? 0 });
          if (phase === 'running') {
            show();
            return true;
          }
          const isBegun = await (phase === 'starting' && starting ? starting : startTask(channel));
          return isBegun && isRunning() && cards.has(name);
        },
        update({ fraction, title, subtitle, transfer }) {
          if (cards.has(name)) {
            cards.set(name, { fraction, title, subtitle, transfer });
            show();
          }
        },
        end(succeeded) {
          if (!cards.delete(name)) {
            return;
          }
          anyFailed ||= !succeeded;
          if (phase !== 'running') {
            return;
          }
          if (cards.size === 0) {
            endTask();
          } else {
            show();
          }
        },
        onExpired(listener) {
          const listeners = expiredListeners.get(name) ?? new Set();
          expiredListeners.set(name, listeners);
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
      };
    },
  };
}

export type SharedWork = ReturnType<typeof shareWork>;
