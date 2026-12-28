// The phone keeps the app running with one task at a time (`modules/background-work`). Posting videos and checking
// how videos end can both want it, so each is a source with a handle of its own here, and the one task covers
// whatever is at work. Each source still decides by itself when to ask and when it is done
// (`video-post/background-work.ts`, `attempts/keep-scan-running.ts`); this only shares the card.

import { cardProgress } from './card-progress';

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
  /** The task runs and this source is on its card: the app is kept running for it. */
  isOnCard: () => boolean;
  /** This source asked and the system has not answered yet. */
  isBeginning: () => boolean;
  /** Hears when `isOnCard` or `isBeginning` may have changed. */
  onCardChange: (listener: () => void) => () => void;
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
  /** The sources that asked and wait for the system's answer. */
  const waiting = new Set<string>();
  const expiredListeners = new Map<string, Set<() => void>>();
  const changeListeners = new Set<() => void>();
  const progress = cardProgress();
  let phase: 'idle' | 'starting' | 'running' = 'idle';
  let starting: Promise<boolean> | null = null;
  /** How the last source to leave ended. The task ends that way: only those on the card when it ends count. */
  let lastSucceeded = true;
  /** Read through a call: an await can change it. */
  const isRunning = () => phase === 'running';
  const tellChange = () => changeListeners.forEach((listener) => listener());
  const fractions = () => new Map([...cards].map(([name, { fraction }]) => [name, fraction]));

  const card = () => {
    const all = [...cards.values()];
    return { fraction: progress.look(fractions()), transfer: mergedTransfer(all), ...mergedWords(all) };
  };
  const show = () => {
    if (phase === 'running' && cards.size > 0) {
      native.update(card());
    }
  };
  /** Who is on the card changed while it runs: keep what was shown, and share the rest. */
  const rebase = () => {
    if (phase === 'running') {
      progress.rebase(fractions());
    }
  };
  const endTask = () => {
    phase = 'idle';
    native.end(lastSucceeded);
    tellChange();
  };

  const startTask = (channel: string | undefined) => {
    phase = 'starting';
    progress.reset();
    const { title, subtitle, transfer } = card();
    const asked = native.begin({ title, subtitle, channel, transfer }).then(
      (isBegun) => isBegun,
      () => false,
    );
    starting = asked;
    void asked.then((isBegun) => {
      starting = null;
      waiting.clear();
      if (!isBegun) {
        phase = 'idle';
        cards.clear();
        tellChange();
        return;
      }
      phase = 'running';
      // Every source left before the system handed it over: nothing to keep running.
      if (cards.size === 0) {
        endTask();
        return;
      }
      show();
      tellChange();
    });
    return asked;
  };

  native.onExpired(() => {
    const told = [...cards.keys()];
    phase = 'idle';
    cards.clear();
    tellChange();
    told.forEach((name) => expiredListeners.get(name)?.forEach((listener) => listener()));
  });

  return {
    source(name: string): WorkHandle {
      return {
        isAvailable: native.isAvailable,
        async begin({ title, subtitle, channel, transfer }) {
          const isNew = !cards.has(name);
          cards.set(name, { title, subtitle, transfer, fraction: cards.get(name)?.fraction ?? 0 });
          if (phase === 'running') {
            // Joins the task that runs: no new request, and the card says so.
            if (isNew) {
              rebase();
              tellChange();
            }
            show();
            return true;
          }
          waiting.add(name);
          tellChange();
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
          lastSucceeded = succeeded;
          if (waiting.delete(name) || phase !== 'running') {
            tellChange();
            return;
          }
          if (cards.size === 0) {
            endTask();
            return;
          }
          rebase();
          show();
          tellChange();
        },
        onExpired(listener) {
          const listeners = expiredListeners.get(name) ?? new Set();
          expiredListeners.set(name, listeners);
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
        isOnCard: () => isRunning() && cards.has(name),
        isBeginning: () => waiting.has(name),
        onCardChange(listener) {
          changeListeners.add(listener);
          return () => {
            changeListeners.delete(listener);
          };
        },
      };
    },
  };
}

export type SharedWork = ReturnType<typeof shareWork>;
