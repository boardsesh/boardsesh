// Which long-running tasks keep the app running in the background, and what the system's one card says about them. The
// rules for asking and letting go are in `keep-kind-running.ts`, one keeper for each kind; the words and the progress
// come from the registry (`task-card.ts`). With the `long-tasks` flag off none of this runs, and each engine has its
// own card (`video-post/background-work.ts`, `attempts/keep-scan-running.ts`).
// docs/mobile/long-running-tasks.md has the rules.

import { movesByItself, type TaskKind, type TaskRecord } from '@boardsesh/long-tasks';
import type { CardFace } from '../../background-work/share-work';
import type { LongTasks } from '../registry';
import type { CardKinds } from './card-kinds';
import type { Halts } from './halts';
import { keepKindRunning, type Keeper } from './keep-kind-running';
import { createTaskCard, type Translate } from './task-card';
import type { AppInFront, BackgroundKind } from './types';

export type PolicyIO = {
  kinds: readonly BackgroundKind[];
  tasks: Pick<
    LongTasks,
    'ids' | 'get' | 'actions' | 'tickedAt' | 'owner' | 'subscribeIds' | 'subscribeTask' | 'subscribeOwner'
  >;
  /** The card of every source together (`shared-work.ts`). */
  shared: { describeWith: (face: (() => CardFace | null) | null) => void };
  halts: Pick<Halts, 'set'>;
  cardKinds: Pick<CardKinds, 'readWith'>;
  app: AppInFront;
  translate: () => Translate;
  now?: () => number;
};

/** Hears every change of a task of these kinds, also of one that comes later. */
function followTasks(tasks: PolicyIO['tasks'], kinds: ReadonlySet<TaskKind>, listener: () => void): () => void {
  const leaves = new Map<string, () => void>();
  const follow = () => {
    const ids = new Set(
      tasks.ids().filter((id) => {
        const record = tasks.get(id);
        return record !== undefined && kinds.has(record.kind);
      }),
    );
    for (const [id, leave] of leaves) {
      if (!ids.has(id)) {
        leave();
        leaves.delete(id);
      }
    }
    for (const id of ids) {
      if (!leaves.has(id)) {
        leaves.set(id, tasks.subscribeTask(id, listener));
      }
    }
  };
  follow();
  const leaveIds = tasks.subscribeIds(() => {
    follow();
    listener();
  });
  return () => {
    leaveIds();
    leaves.forEach((leave) => leave());
  };
}

/** Starts the policy. Returns the way to stop it, which also lets the app go. */
export function runBackgroundPolicy({
  kinds,
  tasks,
  shared,
  halts,
  cardKinds,
  app,
  translate,
  now = Date.now,
}: PolicyIO): () => void {
  const keepers = new Map<BackgroundKind, Keeper>();
  /** What the card says, so the system hears only what changed: whole percents, bytes and other words. */
  let shown: string | null = null;
  const sentBefore = new Map<BackgroundKind, string>();

  /** Automatic work never asks for the card and never joins it. */
  const movingOf = ({ kind, isMoving = ({ state }) => movesByItself(state) }: BackgroundKind): readonly TaskRecord[] =>
    tasks.ids().flatMap((id) => {
      const record = tasks.get(id);
      return record?.kind === kind && record.origin === 'user' && isMoving(record) ? [record] : [];
    });
  const engaged = () => kinds.filter((kind) => keepers.get(kind)?.isEngaged());
  const card = createTaskCard({
    onCard: () => engaged().flatMap((kind) => movingOf(kind).map((record) => ({ record, kind }))),
    tasks,
    translate,
    now,
  });
  shared.describeWith(() => (engaged().length > 0 ? card.face() : null));
  cardKinds.readWith((asked) => engaged().some(({ kind }) => kind === asked));

  // One look for everything that changes together: an engine says that it is done, its adapter tells the registry, and
  // the message about it goes out, in whatever order.
  let isPlanned = false;
  let isStopped = false;
  const look = () => keepers.forEach((keeper) => keeper.look());
  const plan = () => {
    if (isPlanned) {
      return;
    }
    isPlanned = true;
    queueMicrotask(() => {
      isPlanned = false;
      if (!isStopped) {
        look();
      }
    });
  };

  for (const kind of kinds) {
    const keeper = keepKindRunning({
      kind,
      moving: () => movingOf(kind),
      tasks,
      now,
      app,
      plan,
      onHalt: (reason) => halts.set(kind.kind, reason),
      card: {
        request() {
          if (engaged().length === 1) {
            card.reset();
          }
          // The request has no fraction, so the first news always follows it.
          shown = null;
          const { title = '', subtitle = '', tapUrl = null, action = null } = card.face() ?? {};
          const channel = translate().tCommon('backgroundWork.channel');
          return { title, subtitle, tapUrl, action, channel, transfer: kind.transfer?.() };
        },
        news(isBeat) {
          const face = card.face();
          if (!face) {
            return null;
          }
          const transfer = kind.transfer?.();
          const { title, subtitle, fraction, action, tapUrl } = face;
          const key = JSON.stringify([Math.floor(fraction * 100), title, subtitle, action?.label, tapUrl]);
          const sent = JSON.stringify(transfer);
          const isNews = key !== shown || sent !== sentBefore.get(kind);
          shown = key;
          sentBefore.set(kind, sent);
          return isBeat || isNews ? { ...face, transfer } : null;
        },
      },
    });
    keepers.set(kind, keeper);
  }
  let owner = tasks.owner();
  const leaves = [
    followTasks(tasks, new Set(kinds.map(({ kind }) => kind)), plan),
    tasks.subscribeOwner(() => {
      if (owner !== null) {
        keepers.forEach((keeper) => keeper.startOver());
      }
      owner = tasks.owner();
      plan();
    }),
  ];
  plan();
  return () => {
    isStopped = true;
    leaves.forEach((leave) => leave());
    keepers.forEach((keeper) => keeper.stop());
    shared.describeWith(null);
    cardKinds.readWith(null);
  };
}
