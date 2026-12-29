// The phone keeps the app running with one task at a time (`modules/background-work`). Posting videos and checking
// how videos end can both want it, so each is a source with a handle of its own here, and the one task covers
// whatever is at work. Each source still decides by itself when to ask and when it is done
// (`video-post/background-work.ts`, `attempts/keep-scan-running.ts`, or `long-tasks/background/` for all of them with
// the `long-tasks` flag on); this only shares the card.
//
// Each source also says whether it transfers something or works on the phone itself (`mode`), and the native side hears
// what everyone on the card needs together. Android keeps its foreground service while any source is local, and its
// transfer job while any source transfers. So a source that joins or leaves, or a lost network, never ends the task
// under the others (`WorkLedger.kt` holds the rule for handing over). iOS has one task for both.
//
// One of those two can be refused or lost while the other runs. So each source is answered from the one for its own
// mode: only then will its work go on whatever happens to the other's.

import type {
  ActionKind,
  CardTaps,
  ExpiredReason,
  KeeperState,
  LocalKind,
  Transfer,
  WorkAction,
  WorkMode,
  WorkNeed,
  WorkRequest,
  WorkUpdate,
  WorkWords,
} from '../../../modules/background-work/src/index';
import { cardProgress } from './card-progress';

export type {
  ActionKind,
  CardTaps,
  ExpiredReason,
  KeeperState,
  LocalKind,
  Transfer,
  WorkAction,
  WorkMode,
  WorkNeed,
  WorkRequest,
  WorkWords,
};

/** Your videos: where a tap on the card for posts and the check of their endings leads. */
export const YOUR_VIDEOS_URL = 'com.boardsesh.app://my-attempts';

/** What the native module offers (`modules/background-work/src/index.ts`). */
export type NativeWork = {
  isAvailable: (mode?: WorkMode) => boolean;
  begin: (request: WorkRequest) => Promise<boolean>;
  update: (card: WorkUpdate) => void;
  end: (succeeded: boolean) => void;
  /** What keeps the app running for work of this mode. */
  keeperOf: (mode: WorkMode) => KeeperState;
  onKeeperChange: (listener: () => void) => () => void;
  /** Asks again for a keeper that was refused or lost. */
  retry: () => void;
  onExpiring: (listener: (reason: ExpiredReason) => void | Promise<void>) => () => void;
  onExpired: (listener: (reason: ExpiredReason) => void) => () => void;
  onAction: (listener: (action: ActionKind) => void) => () => void;
};

/** What a source asks with: its own card, and what kind of work it is. The needs of all are worked out here. */
export type SourceRequest = Omit<WorkRequest, 'needs'> & {
  /** `transfer` when never named. Work that turns from one into the other asks again with the new one. */
  mode?: WorkMode;
  /** For local work: `data` when left out. */
  localKind?: LocalKind;
};

/** One source's way to the shared task. */
export type WorkHandle = {
  /** The phone can keep the app running for work of this mode, `transfer` when left out. */
  isAvailable: (mode?: WorkMode) => boolean;
  /**
   * True once the app is kept running for this source's own mode. False with the task running for others means: it can
   * stop at any time for this one, so say "Keep Boardsesh open until this finishes." The source stays on the card and
   * may still get what it needs, now or when the climber is back in the app (`onCardChange`). So whatever this
   * answers, call `end` when the work is over or no longer wants to go on in the background.
   */
  begin: (request: SourceRequest) => Promise<boolean>;
  /**
   * A `tapUrl` or `action` that is left out stays; null takes it away. Call it at least every few minutes, also when
   * nothing changed: Android stops local work that says nothing for ten.
   */
  update: (card: { fraction: number; transfer?: Transfer } & WorkWords & CardTaps) => void;
  /** This source is done. The task ends with the last one. */
  end: (succeeded: boolean) => void;
  /** The system or the climber stopped the task while this source was on its card. */
  onExpired: (listener: (reason: ExpiredReason) => void) => () => void;
  /** Right before that, with up to half a second to write to the phone how far this source got. */
  onExpiring: (listener: (reason: ExpiredReason) => void | Promise<void>) => () => void;
  /** The climber tapped the card's button while this source was on it. */
  onAction: (listener: (action: ActionKind) => void) => () => void;
  /** This source is on the card and what its own mode needs is running: the app is kept running for it. */
  isOnCard: () => boolean;
  /** This source asked and the system has not answered yet. */
  isBeginning: () => boolean;
  /** Hears when `isOnCard` or `isBeginning` may have changed. */
  onCardChange: (listener: () => void) => () => void;
};

type Card = WorkWords & CardTaps & { fraction: number; transfer?: Transfer; need?: WorkNeed };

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

/** Work that doesn't say is a transfer, and local work that doesn't say what it is about is `data`. */
export const needOf = (mode: WorkMode = 'transfer', localKind: LocalKind = 'data'): WorkNeed =>
  mode === 'local' ? localKind : 'transfer';

const modeOf = ({ need = 'transfer' }: Card): WorkMode => (need === 'transfer' ? 'transfer' : 'local');

/** What the sources need together, each once. */
export const mergedNeeds = (cards: readonly Card[]): WorkNeed[] => [
  ...new Set(cards.map(({ need = 'transfer' }) => need)),
];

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
  /** The sources that asked and wait for the system's answer, with who to tell. */
  const waiting = new Map<string, Set<() => void>>();
  const expiring = listenersByName<ExpiredReason, Promise<void>>();
  const expired = listenersByName<ExpiredReason, void>();
  const actions = listenersByName<ActionKind, void>();
  const changeListeners = new Set<() => void>();
  const progress = cardProgress();
  let phase: 'idle' | 'starting' | 'running' = 'idle';
  let starting: Promise<boolean> | null = null;
  /** The last request to the system while the task starts, and what it asked for. */
  let request: { answer: Promise<boolean>; needs: readonly WorkNeed[] } | null = null;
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
      needs: mergedNeeds(all),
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

  const askSystem = (channel: string | undefined) => {
    const { title, subtitle, transfer, tapUrl, action, needs } = card();
    const answer = native.begin({ title, subtitle, channel, transfer, tapUrl, action, needs }).then(
      (isBegun) => isBegun,
      () => false,
    );
    request = { answer, needs };
  };
  /** A source that joins while the system still thinks may need what was not asked for: a job waits for a network. */
  const askForMore = (channel: string | undefined) => {
    if (request && mergedNeeds([...cards.values()]).some((need) => !request?.needs.includes(need))) {
      askSystem(channel);
    }
  };
  /** The answer to the last request counts: an earlier no can be followed by a yes. */
  const lastAnswer = async (): Promise<boolean> => {
    let isBegun = false;
    for (let heard: typeof request = null; request && heard !== request;) {
      heard = request;
      isBegun = await heard.answer;
    }
    // At once: from here on nobody hears another request, so a source that joins now must not make one.
    request = null;
    return isBegun;
  };

  const startTask = (channel: string | undefined) => {
    phase = 'starting';
    progress.reset();
    askSystem(channel);
    const asked = lastAnswer();
    starting = asked;
    void asked.then((isBegun) => {
      starting = null;
      if (!isBegun) {
        phase = 'idle';
        cards.clear();
        answerSettled();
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
      answerSettled();
      tellChange();
    });
    return asked;
  };

  const keeperOf = (name: string): KeeperState => {
    const own = cards.get(name);
    return isRunning() && own ? native.keeperOf(modeOf(own)) : 'none';
  };
  const answer = (name: string) => {
    const tell = waiting.get(name);
    waiting.delete(name);
    tell?.forEach((heard) => heard());
  };
  /** Answers everyone who waits and whose own keeper has started or been refused. */
  const answerSettled = () =>
    [...waiting.keys()].filter((name) => keeperOf(name) !== 'starting').forEach((name) => answer(name));
  const answered = (name: string) =>
    new Promise<void>((resolve) => {
      const tell = waiting.get(name);
      if (tell) {
        tell.add(resolve);
      } else {
        resolve();
      }
    });

  native.onKeeperChange(() => {
    if (isRunning()) {
      answerSettled();
      tellChange();
    }
  });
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
    answerSettled();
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
        async begin({ title, subtitle, channel, transfer, mode, localKind, ...taps }) {
          if (expiringNames) {
            // Nothing can join a task that ends, and no new one can start before it has.
            return false;
          }
          const before = cards.get(name);
          const isNew = before === undefined;
          const { tapUrl = before?.tapUrl, action = before?.action } = taps;
          // Like those, the kind of work stays until the source names another.
          const need = before && mode === undefined ? before.need : needOf(mode, localKind);
          cards.set(name, { title, subtitle, transfer, tapUrl, action, fraction: before?.fraction ?? 0, need });
          waiting.set(name, waiting.get(name) ?? new Set());
          if (phase === 'running') {
            // Joins the task that runs: no new request, and the card says so. Android starts what this one needs.
            if (isNew) {
              rebase();
            }
            show();
            if (keeperOf(name) === 'none') {
              native.retry();
            }
            answerSettled();
            tellChange();
          } else {
            tellChange();
            askForMore(channel);
            await (phase === 'starting' && starting ? starting : startTask(channel));
          }
          await answered(name);
          return keeperOf(name) === 'running';
        },
        update({ fraction, title, subtitle, transfer, ...taps }) {
          const before = cards.get(name);
          if (before) {
            const { tapUrl = before.tapUrl, action = before.action } = taps;
            cards.set(name, { fraction, title, subtitle, transfer, tapUrl, action, need: before.need });
            show();
          }
        },
        end(succeeded) {
          if (!cards.delete(name)) {
            return;
          }
          lastSucceeded = succeeded;
          answer(name);
          if (expiringNames) {
            // The system ends the task itself, and says so.
            return;
          }
          if (phase !== 'running') {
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
        isOnCard: () => keeperOf(name) === 'running',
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
