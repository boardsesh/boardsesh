// Keeps the app running for one kind of task, by three rules:
// 1. Asked in this session. The system wants a request in answer to the climber, so only a tap or coming back to the
//    app starts one, with the app in front. Work that goes on by itself after a relaunch never does.
// 2. Held back. After the system stopped it or said no, not again until the climber is back in the app or asks again.
// 3. Notify, then end. iOS can suspend the app as soon as the card ends, so a message about the work goes first.
// It never stops or loses work. Everything here is per kind; what the card says is for all of them (`task-card.ts`).

import { CARD_HEARTBEAT_MS, CARD_HUNG_MS, cardActionOf, type HaltReason, type TaskRecord } from '@boardsesh/long-tasks';
import { NOTICE_MS, settleWithin } from '../../background-work/settle-within';
import type { WorkHandle } from '../../background-work/share-work';
import type { LongTasks } from '../registry';
import type { AppInFront, BackgroundKind, Message } from './types';

type Request = Parameters<WorkHandle['begin']>[0];
type Update = Parameters<WorkHandle['update']>[0];

export type KeeperIO = {
  kind: BackgroundKind;
  /** The tasks of this kind that come further without the climber. */
  moving: () => readonly TaskRecord[];
  tasks: Pick<LongTasks, 'get' | 'actions' | 'tickedAt'>;
  now: () => number;
  app: AppInFront;
  card: {
    /** What to ask the system with. This kind counts as on the card by then. */
    request: () => Request;
    /** What to say now, or null when the card says that already. Always something with `isBeat`. */
    news: (isBeat: boolean) => Update | null;
  };
  /** The app is no longer kept running for this kind while the climber is away, or that is over. */
  onHalt: (reason: HaltReason | null) => void;
  /** Something changed that asks for another `look`, after everything that changes with it. */
  plan: () => void;
};

export type Keeper = {
  look: () => void;
  /** On the card, or asking for it. */
  isEngaged: () => boolean;
  /** Another account: what the last climber asked for no longer counts. */
  startOver: () => void;
  stop: () => void;
};

export function keepKindRunning({ kind, moving, tasks, now, app, card, onHalt, plan }: KeeperIO): Keeper {
  const { work } = kind;
  /** `ending`: nothing moves any more, and the card stays until the phone has the message about it. */
  let phase: 'idle' | 'starting' | 'running' | 'ending' = 'idle';
  let isStopped = false;
  let isAsked = !kind.asked;
  let isHeldBack = false;
  /** In another app or locked since the app was last in front: under the phone's own sheet is no leaving. */
  let wasAway = app.isAway();
  let onCardIds: readonly string[] = [];
  /** The message about the run, while the phone takes it. */
  let saying: Promise<void> | null = null;
  /** Counts the runs that ended, so a wait for an older message ends no later card. */
  let ended = 0;
  let endsWith = false;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let begunAt = 0;

  const stopHeartbeat = () => {
    if (heartbeat !== null) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
  };

  const show = (isBeat = false) => {
    const update = card.news(isBeat);
    if (update) {
      work.update(update);
    }
  };

  /** Something of this kind came further not long ago. Without that no sign of life: the system may end work that hangs. */
  const isAlive = () => {
    const ticks = moving().map(({ id, updatedAt }) => tasks.tickedAt(id) ?? updatedAt);
    return now() - Math.max(begunAt, ...ticks) < CARD_HUNG_MS;
  };
  const beat = () => {
    if (isAlive()) {
      show(true);
    }
  };

  const run = () => {
    phase = 'running';
    heartbeat ??= setInterval(beat, CARD_HEARTBEAT_MS);
    onCardIds = moving().map(({ id }) => id);
    show();
  };

  const letGo = (thisRun: number) => {
    if (phase !== 'ending' || thisRun !== ended) {
      return;
    }
    saying = null;
    if (moving().length > 0) {
      // More came in meanwhile. The same card carries on: from the background no new one could begin.
      run();
      return;
    }
    phase = 'idle';
    work.end(endsWith);
  };

  const finish = () => {
    phase = 'ending';
    stopHeartbeat();
    endsWith =
      kind.hasSucceeded?.() ?? (onCardIds.length > 0 && onCardIds.every((id) => tasks.get(id)?.state.is === 'done'));
    ended += 1;
    const thisRun = ended;
    void Promise.resolve(saying).then(() => letGo(thisRun));
  };

  const start = () => {
    phase = 'starting';
    saying = null;
    begunAt = now();
    kind.onBegin?.();
    void work.begin(card.request()).then((isBegun) => {
      if (isStopped) {
        work.end(false);
        return;
      }
      if (isBegun) {
        phase = 'running';
      } else {
        phase = 'idle';
        isHeldBack = true;
        // Others may be on the card. This one asks again once the climber is back, and holds nothing until then.
        work.end(false);
      }
      look();
    });
  };

  function look(): void {
    if (isStopped || phase === 'starting' || phase === 'ending') {
      return;
    }
    const isAtWork = moving().length > 0;
    if (phase === 'running') {
      if (isAtWork) {
        run();
      } else {
        finish();
      }
      return;
    }
    if (isAtWork && app.isFront() && isAsked && !isHeldBack && work.isAvailable()) {
      start();
    }
  }

  const stops = [
    app.subscribe(() => {
      // Read at once: the app can be in front again by the time of the look.
      wasAway ||= app.isAway();
      if (app.isFront() && wasAway) {
        wasAway = false;
        isHeldBack = false;
        isAsked = true;
        onHalt(null);
        kind.onReturn?.();
      }
      plan();
    }),
    kind.asked?.(() => {
      isAsked = true;
      if (app.isFront() && isHeldBack) {
        isHeldBack = false;
        onHalt(null);
      }
      plan();
    }),
    kind.notices?.((message: Message) => {
      if (app.isAway() && work.isAvailable()) {
        saying = settleWithin(message(), NOTICE_MS);
      }
    }),
    ...(kind.changes ?? []).map((subscribe) => subscribe(plan)),
    work.onExpired((reason) => {
      phase = 'idle';
      stopHeartbeat();
      isHeldBack = true;
      // In front it goes on without the card, so nothing halts it.
      if (app.isAway()) {
        onHalt(reason);
      }
    }),
    // Every task on the card had this button (`task-card.ts`). One that changed since does nothing else instead.
    work.onAction((action) => {
      for (const record of moving()) {
        const actions = tasks.actions(record.id);
        if (cardActionOf(record, actions) === action) {
          actions[action]?.();
        }
      }
    }),
  ];

  return {
    look,
    isEngaged: () => phase !== 'idle',
    startOver() {
      isAsked = !kind.asked;
      isHeldBack = false;
      onHalt(null);
      kind.onReturn?.();
    },
    stop() {
      isStopped = true;
      stops.forEach((stop) => stop?.());
      stopHeartbeat();
      if (phase === 'running' || phase === 'ending') {
        work.end(phase === 'ending' && endsWith);
      }
      phase = 'idle';
      onHalt(null);
    },
  };
}
