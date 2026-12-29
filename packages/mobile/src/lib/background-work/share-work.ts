// The phone keeps the app running with one task at a time (`modules/background-work`). Posting videos and checking
// how videos end can both want it, so each is a source with a handle of its own here, and the one task covers
// whatever is at work. Each source still decides by itself when to ask and when it is done
// (`video-post/background-work.ts`, `attempts/keep-scan-running.ts`, or `long-tasks/background/` for all of them with
// the `long-tasks` flag on); this only shares the card.

import type {
  ActionKind,
  CardTaps,
  ExpiredReason,
  Transfer,
  WorkAction,
  WorkRequest,
  WorkWords,
} from '../../../modules/background-work/src/index';
import { cardProgress } from './card-progress';

export type { ActionKind, CardTaps, ExpiredReason, Transfer, WorkAction, WorkRequest, WorkWords };

/** Your videos: where a tap on the card for posts and the check of their endings leads. */
export const YOUR_VIDEOS_URL = 'com.boardsesh.app://my-attempts';

/** What the native module offers (`modules/background-work/src/index.ts`). */
export type NativeWork = {
  isAvailable: () => boolean;
  begin: (request: WorkRequest) => Promise<boolean>;
  update: (card: { fraction: number; transfer?: Transfer } & Partial<WorkWords> & CardTaps) => void;
  end: (succeeded: boolean) => void;
  onExpiring: (listener: (reason: ExpiredReason) => void | Promise<void>) => () => void;
  onExpired: (listener: (reason: ExpiredReason) => void) => () => void;
  onAction: (listener: (action: ActionKind) => void) => () => void;
};

/** One source's way to the shared task. The same calls as the module, so a source can't tell them apart. */
export type WorkHandle = {
  isAvailable: () => boolean;
  /** True once the task runs with this source on its card. */
  begin: (request: WorkRequest) => Promise<boolean>;
  /** A `tapUrl` or `action` that is left out stays; null takes it away. */
  update: (card: { fraction: number; transfer?: Transfer } & WorkWords & CardTaps) => void;
  /** This source is done. The task ends with the last one. */
  end: (succeeded: boolean) => void;
  /** The system or the climber stopped the task while this source was on its card. */
  onExpired: (listener: (reason: ExpiredReason) => void) => () => void;
  /** Right before that, with up to half a second to write to the phone how far this source got. */
  onExpiring: (listener: (reason: ExpiredReason) => void | Promise<void>) => () => void;
  /** The climber tapped the card's button while this source was on it. */
  onAction: (listener: (action: ActionKind) => void) => () => void;
  /** The task runs and this source is on its card: the app is kept running for it. */
  isOnCard: () => boolean;
  /** This source asked and the system has not answered yet. */
  isBeginning: () => boolean;
  /** Hears when `isOnCard` or `isBeginning` may have changed. */
  onCardChange: (listener: () => void) => () => void;
};

type Card = WorkWords & CardTaps & { fraction: number; transfer?: Transfer };

/** What the card says and does as one, in place of what is put together from each source. */
export type CardFace = WorkWords & { fraction: number; tapUrl: string | null; action: WorkAction | null };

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

/**
 * Where a tap leads: to the first source that has a place to go. The button only when every source on the card has the
 * same one, because one tap reaches them all.
 */
export function mergedTaps(cards: readonly Card[]): { tapUrl: string | null; action: WorkAction | null } {
  const action = cards[0]?.action ?? null;
  return {
    tapUrl: cards.find(({ tapUrl }) => tapUrl)?.tapUrl ?? null,
    action: cards.every((card) => card.action?.kind === action?.kind) ? action : null,
  };
}

/** One set of listeners for each source, by name. */
function listenersByName<Told, Answer>() {
  const all = new Map<string, Set<(told: Told) => Answer>>();
  return {
    add(name: string, listener: (told: Told) => Answer) {
      const listeners = all.get(name) ?? new Set();
      all.set(name, listeners);
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    tell: (names: Iterable<string>, told: Told): Answer[] =>
      [...names].flatMap((name) => [...(all.get(name) ?? [])].map((listener) => listener(told))),
  };
}

export function shareWork(native: NativeWork) {
  /** The sources on the card, in the order they asked. */
  const cards = new Map<string, Card>();
  /** The sources that asked and wait for the system's answer. */
  const waiting = new Set<string>();
  const expiring = listenersByName<ExpiredReason, Promise<void>>();
  const expired = listenersByName<ExpiredReason, void>();
  const actions = listenersByName<ActionKind, void>();
  const changeListeners = new Set<() => void>();
  const progress = cardProgress();
  let phase: 'idle' | 'starting' | 'running' = 'idle';
  let starting: Promise<boolean> | null = null;
  /** How the last source to leave ended. The task ends that way: only those on the card when it ends count. */
  let lastSucceeded = true;
  /** The sources that were on the card when the system said it lets the app go, until it has. Null at any other time. */
  let expiringNames: readonly string[] | null = null;
  let describe: (() => CardFace | null) | null = null;
  /** Read through a call: an await can change it. */
  const isRunning = () => phase === 'running' && expiringNames === null;
  const tellChange = () => changeListeners.forEach((listener) => listener());
  const fractions = () => new Map([...cards].map(([name, { fraction }]) => [name, fraction]));

  const card = () => {
    const all = [...cards.values()];
    return {
      fraction: progress.look(fractions()),
      transfer: mergedTransfer(all),
      ...mergedWords(all),
      ...mergedTaps(all),
      ...describe?.(),
    };
  };
  const show = () => {
    if (isRunning() && cards.size > 0) {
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
    const { title, subtitle, transfer, tapUrl, action } = card();
    const asked = native.begin({ title, subtitle, channel, transfer, tapUrl, action }).then(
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

  native.onExpiring(async (reason) => {
    // Nobody is kept running from here on, as the module's own `isRunning` says, though `onExpired` is up to half a
    // second away.
    expiringNames = [...cards.keys()];
    const saving = expiring.tell(expiringNames, reason);
    tellChange();
    await Promise.allSettled(saving);
  });
  native.onAction((action) => {
    actions.tell(cards.keys(), action);
  });
  native.onExpired((reason) => {
    // Also a source that let go in between: the system stopped it, whatever it made of that.
    const told = expiringNames ?? [...cards.keys()];
    expiringNames = null;
    phase = 'idle';
    cards.clear();
    tellChange();
    expired.tell(told, reason);
  });

  return {
    /** From now on the card says this instead, for as long as it isn't null. The bytes stay those of the sources. */
    describeWith(face: (() => CardFace | null) | null): void {
      describe = face;
    },
    source(name: string): WorkHandle {
      return {
        isAvailable: native.isAvailable,
        async begin({ title, subtitle, channel, transfer, ...taps }) {
          if (expiringNames) {
            // Nothing can join a task that ends, and no new one can start before it has.
            return false;
          }
          const before = cards.get(name);
          const isNew = before === undefined;
          const { tapUrl = before?.tapUrl, action = before?.action } = taps;
          cards.set(name, { title, subtitle, transfer, tapUrl, action, fraction: before?.fraction ?? 0 });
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
        update({ fraction, title, subtitle, transfer, ...taps }) {
          const before = cards.get(name);
          if (before) {
            const { tapUrl = before.tapUrl, action = before.action } = taps;
            cards.set(name, { fraction, title, subtitle, transfer, tapUrl, action });
            show();
          }
        },
        end(succeeded) {
          if (!cards.delete(name)) {
            return;
          }
          lastSucceeded = succeeded;
          if (expiringNames) {
            // The system ends the task itself, and says so.
            return;
          }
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
        onExpired: (listener) => expired.add(name, listener),
        // Async, so one that throws at once doesn't keep the others from saving.
        onExpiring: (listener) => expiring.add(name, async (reason) => listener(reason)),
        onAction: (listener) => actions.add(name, listener),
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
