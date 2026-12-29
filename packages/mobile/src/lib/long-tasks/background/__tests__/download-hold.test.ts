// The hold and the card, with the sync's own guard, the shared card and the policy as they are. Only the phone is not real.
import {
  isWaitingForForeground,
  onTeardown,
  runGuardedPullWrite,
  setSigningOut,
  shouldYield,
  type OfflineDatabase,
  type SqlExecutor,
} from '@boardsesh/offline-sync';
import type { TaskRecord } from '@boardsesh/long-tasks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  holdDownloadsInBackground,
  isAppAway,
  onAppAway,
  releaseBackgroundHold,
  trackAppAway,
} from '../../../../offline/background-hold';
import { fakeNativeWork } from '../../../background-work/__tests__/fake-native-work';
import { shareWork } from '../../../background-work/share-work';
import { fakePhone, task } from '../../__tests__/task-fixture';
import { createLongTasks } from '../../registry';
import { followDownloadHold } from '../download-hold';
import { createCardKinds } from '../card-kinds';
import { createHalts } from '../halts';
import { runBackgroundPolicy } from '../policy';

const KILTER = 'kilter:1:10';
const TENSION = 'tension:9:1';

/** The system answers a request when the test says so. */
function openApp() {
  const system = fakeNativeWork();
  let answer: ((isBegun: boolean) => void) | null = null;
  system.native.begin.mockImplementation(
    () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
  );
  const shared = shareWork(system.native);
  const work = shared.source('board-download');
  const tasks = createLongTasks({
    now: Date.now,
    schedule: () => () => {},
    storage: fakePhone().storage(),
    maySave: () => false,
  });
  tasks.setOwner('alex');
  const asked = new Set<() => void>();
  const fronts = new Set<() => void>();
  const settle = () => vi.advanceTimersByTimeAsync(0);
  const wake = vi.fn();
  const stopHold = followDownloadHold({
    tasks,
    work,
    isAway: isAppAway,
    onAway: onAppAway,
    hold: holdDownloadsInBackground,
    release: releaseBackgroundHold,
    wake,
  });
  const stopPolicy = runBackgroundPolicy({
    kinds: [
      {
        kind: 'board-download',
        work,
        words: (_t, { key }) => key,
        button: (_t, action) => `${action} download`,
        asked: (listener) => {
          asked.add(listener);
          return () => void asked.delete(listener);
        },
      },
    ],
    tasks,
    shared,
    halts: createHalts(),
    cardKinds: createCardKinds(),
    app: {
      isFront: () => !isAppAway(),
      isAway: isAppAway,
      subscribe: (listener) => {
        fronts.add(listener);
        return () => void fronts.delete(listener);
      },
    },
    translate: () => ({ t: String, tCommon: String }) as never,
  });
  const go = async (isAway: boolean) => {
    trackAppAway(isAway);
    fronts.forEach((listener) => listener());
    await settle();
  };
  return {
    ...system,
    tasks,
    wake,
    settle,
    shared,
    lock: () => go(true),
    open: () => go(false),
    says: async (isBegun: boolean) => {
      answer?.(isBegun);
      await settle();
    },
    download: async (scopeKey: string, change: Partial<TaskRecord> = {}) => {
      const stop = () => tasks.upsert(row(scopeKey, { state: { is: 'stopped' } }));
      tasks.upsert(row(scopeKey, change), { stop });
      asked.forEach((listener) => listener());
      await settle();
    },
    close: () => {
      stopPolicy();
      stopHold();
    },
  };
}
const row = (scopeKey: string, change: Partial<TaskRecord> = {}) =>
  task(`board-download:${scopeKey}`, { kind: 'board-download', updatedAt: Date.now(), ...change });

const goesOn = (scopeKey = KILTER) => !shouldYield(scopeKey);
/** Both the board and what every sync does first. */
const expectStopped = () => expect([shouldYield(), shouldYield(KILTER)]).toEqual([true, true]);

let app: ReturnType<typeof openApp>;
/** They tapped it, the system said yes, and they locked the phone. */
const downloadLocked = async () => {
  await app.download(KILTER);
  await app.says(true);
  await app.lock();
  expect(goesOn()).toBe(true);
};
beforeEach(() => {
  vi.useFakeTimers();
  app = openApp();
});
afterEach(() => {
  app.close();
  setSigningOut(false);
  trackAppAway(false);
  vi.useRealTimers();
});

describe('when a hold is there', () => {
  it('is in place before the engine asks whether to stop', async () => {
    await app.download(KILTER);
    await app.says(true);
    const heard: boolean[] = [];
    const leave = onTeardown(() => heard.push(goesOn()));
    trackAppAway(true);
    leave();
    expect(heard).toEqual([true]);
  });

  it('is only for the boards on the card, never for automatic ones', async () => {
    await app.download(TENSION, { origin: 'automatic' });
    expect(app.native.begin).not.toHaveBeenCalled();
    await downloadLocked();
    expect(goesOn(TENSION)).toBe(false);
  });

  it('starts late when the system says yes with the phone locked, and wakes the engine', async () => {
    await app.download(KILTER);
    await app.lock();
    expectStopped();
    await app.says(true);
    expect(goesOn()).toBe(true);
    expect(app.wake).toHaveBeenCalledOnce();
  });

  it('is not there for a card that is about something else', async () => {
    const posting = app.shared.source('posting');
    void posting.begin({ title: 'Posting', subtitle: '' });
    await app.says(true);
    app.tasks.upsert(row(KILTER));
    await app.lock();
    expect(posting.isOnCard()).toBe(true);
    expectStopped();
    posting.end(true);
  });
});

describe('every way out', () => {
  it('lets go when the download is done', async () => {
    await downloadLocked();
    app.tasks.upsert(row(KILTER, { state: { is: 'done' } }));
    expectStopped();
  });

  it('lets go when it failed', async () => {
    await downloadLocked();
    app.tasks.upsert(row(KILTER, { state: { is: 'failed', reason: { namespace: '', key: '' }, isRetryable: true } }));
    expectStopped();
  });

  it('keeps the other board when one of two is done', async () => {
    await app.download(TENSION);
    await downloadLocked();
    app.tasks.upsert(row(KILTER, { state: { is: 'done' } }));
    expect([goesOn(KILTER), goesOn(TENSION)]).toEqual([false, true]);
  });

  it('lets go on Stop, on the card and in the app', async () => {
    await downloadLocked();
    app.tap('stop');
    expectStopped();
  });

  it('lets go when the row is taken away', async () => {
    await downloadLocked();
    app.tasks.remove(`board-download:${KILTER}`);
    expectStopped();
  });

  it('never holds after a no, also one that comes with the phone locked', async () => {
    await app.download(KILTER);
    await app.lock();
    await app.says(false);
    expectStopped();
    app.tasks.upsert(row(KILTER, { progress: { type: 'fraction', fraction: 0.5 } }));
    expectStopped();
    expect(app.wake).not.toHaveBeenCalled();
  });

  it('lets go in the same call as the system says that time is up', async () => {
    await downloadLocked();
    app.expiring('system');
    expectStopped();
    // The half second in between: a tick must not bring it back.
    app.tasks.upsert(row(KILTER, { progress: { type: 'fraction', fraction: 0.6 } }));
    expectStopped();
    app.expired('system');
    await app.settle();
    expectStopped();
  });

  it('lets go when the system stops it without a warning', async () => {
    await downloadLocked();
    app.expired('system');
    expectStopped();
  });

  it('lets go at the warning alone, before the card says that anything changed', async () => {
    let isOnCard = true;
    const warned = new Set<() => void>();
    app.tasks.upsert(row(KILTER));
    const stop = followDownloadHold({
      tasks: app.tasks,
      work: {
        isOnCard: () => isOnCard,
        onCardChange: () => () => {},
        onExpiring: (listener) => {
          warned.add(() => void listener('system'));
          return () => {};
        },
      },
      isAway: () => true,
      onAway: () => () => {},
      hold: holdDownloadsInBackground,
      release: releaseBackgroundHold,
      wake: app.wake,
    });
    trackAppAway(true);
    holdDownloadsInBackground([{ boardType: 'kilter', layoutId: 1, sizeId: 10 }]);
    isOnCard = false;
    warned.forEach((warn) => warn());
    expectStopped();
    stop();
  });

  it('writes nothing of a batch that waited behind another writer when time ran out', async () => {
    await downloadLocked();
    const statements = vi.fn(async () => undefined);
    const db = {
      withExclusiveTransactionAsync: (work: (transaction: SqlExecutor) => Promise<void>) =>
        work({ execAsync: statements, runAsync: statements } as unknown as SqlExecutor),
    } as unknown as OfflineDatabase;
    let finishOther = () => {};
    const other = runGuardedPullWrite(
      db,
      { site: 'other', canWrite: () => true },
      () =>
        new Promise<void>((resolve) => {
          finishOther = resolve;
        }),
    );
    const write = vi.fn(async () => undefined);
    const batch = runGuardedPullWrite(db, { site: 'batch', canWrite: () => goesOn() }, write);
    await app.settle();
    app.expiring('system');
    finishOther();
    await other;
    expect(await batch).toBe(false);
    expect(write).not.toHaveBeenCalled();
  });

  it.each([
    ['a sign-out', () => setSigningOut(true)],
    ['a change of account', () => app.tasks.setOwner('sam')],
    ['the account leaving the phone', () => app.tasks.forgetAccounts()],
  ])('lets go at %s', async (_name, happens) => {
    await downloadLocked();
    happens();
    expectStopped();
    app.tasks.upsert(row(KILTER));
    expectStopped();
  });

  it('has no hold left once they are back, and holds again at the next lock only with a card', async () => {
    await downloadLocked();
    await app.open();
    app.tasks.upsert(row(KILTER, { state: { is: 'done' } }));
    await app.settle();
    expect(app.native.end).toHaveBeenCalled();
    await app.lock();
    expectStopped();
  });

  it('lets go for good at a sign-out, whatever the card and the row still say', async () => {
    await downloadLocked();
    setSigningOut(true);
    expectStopped();
    // The row and the card are still there while the account leaves. No news of either brings the hold back.
    app.tasks.upsert(row(KILTER, { progress: { type: 'fraction', fraction: 0.9 } }));
    trackAppAway(true);
    expectStopped();
    expect(isWaitingForForeground(KILTER)).toBe(false);
  });

  it('is done by the time the warning returns, with nothing awaited and no row read', async () => {
    await downloadLocked();
    const ids = vi.spyOn(app.tasks, 'ids');
    const heard: boolean[] = [];
    const leave = onTeardown(() => heard.push(shouldYield(KILTER), ids.mock.calls.length === 0));
    app.expiring('system');
    leave();
    expect(heard).toEqual([true, true]);
  });

  it('lets go when the policy stops', async () => {
    await downloadLocked();
    app.close();
    expectStopped();
  });
});
