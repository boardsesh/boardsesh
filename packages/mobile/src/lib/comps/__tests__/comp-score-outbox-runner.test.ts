import { describe, expect, it } from 'vitest';
import { createCompScoreOutbox, type CompOutboxIO } from '../comp-score-outbox-runner';
import { parseOutbox, type CompTap, type CompTapResult } from '../comp-score-outbox';

type Base = { revision: number };

type PendingSend = {
  categoryUuid: string;
  taps: readonly CompTap[];
  resolve: (answer: { results: readonly CompTapResult[]; snapshot: Base | null }) => void;
  reject: (error: unknown) => void;
};

/** In-memory storage, a manual clock and sends the test answers by hand. */
function harness() {
  const storage = new Map<string, string>();
  const sends: PendingSend[] = [];
  const timers: { run: () => void; at: number }[] = [];
  const snapshots: { compUuid: string; snapshot: Base }[] = [];
  const order: string[] = [];
  let now = 1_000;
  let base: Base | null = { revision: 1 };
  const unreadable: string[] = [];
  let snapshotThrows = false;
  const io: CompOutboxIO<Base> = {
    load: (ownerId) => storage.get(ownerId) ?? null,
    keepUnreadable: (_ownerId, text) => {
      unreadable.push(text);
    },
    save: (ownerId, text) => {
      storage.set(ownerId, text);
    },
    send: (categoryUuid, taps) =>
      new Promise((resolve, reject) => {
        sends.push({ categoryUuid, taps, resolve, reject });
      }),
    classify: (error) => (error instanceof Error && error.message === 'forbidden' ? 'refused' : 'retry'),
    captureBase: () => base,
    onSnapshot: (compUuid, snapshot) => {
      if (snapshotThrows) {
        throw new Error('cache');
      }
      order.push('snapshot');
      snapshots.push({ compUuid, snapshot });
    },
    now: () => now,
    setTimer: (run, ms) => {
      const timer = { run, at: now + ms };
      timers.push(timer);
      return timer;
    },
    clearTimer: (handle) => {
      const index = timers.indexOf(handle as (typeof timers)[number]);
      if (index >= 0) {
        timers.splice(index, 1);
      }
    },
  };
  const outbox = createCompScoreOutbox(io);
  outbox.subscribe(() => order.push(`state:${outbox.getState().waiting.length}`));
  return {
    outbox,
    storage,
    sends,
    timers,
    snapshots,
    order,
    unreadable,
    setBase: (next: Base | null) => {
      base = next;
    },
    breakSnapshots: () => {
      snapshotThrows = true;
    },
    advance: (ms: number) => {
      now += ms;
      for (const timer of timers.filter((candidate) => candidate.at <= now)) {
        timers.splice(timers.indexOf(timer), 1);
        timer.run();
      }
    },
  };
}

let nextId = 0;
function tap(kind: CompTap['kind'] = 'fall', categoryUuid = 'category-1'): CompTap {
  nextId += 1;
  return {
    id: `tap-${nextId}`,
    compUuid: categoryUuid === 'category-1' ? 'comp-1' : 'comp-2',
    categoryUuid,
    kind,
    entrantUuid: 'sam',
    rungUuid: 'r1',
    targetEventId: null,
    tappedAt: nextId,
    firstSentAt: null,
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const accept = (taps: readonly CompTap[]): CompTapResult[] =>
  taps.map((sent, index) => ({ id: sent.id, accepted: true, seq: index + 1, reason: null }));

describe('createCompScoreOutbox', () => {
  it('keeps nothing without an account', () => {
    const { outbox, sends } = harness();
    expect(outbox.enqueue(tap())).toBe(false);
    expect(sends).toHaveLength(0);
  });

  it('saves a tap before sending it, then sends taps in order, one batch at a time', async () => {
    const { outbox, storage, sends } = harness();
    outbox.setOwner('judge-1');
    const first = tap();
    outbox.enqueue(first);
    expect(storage.get('judge-1')).toContain(first.id);
    expect(sends).toHaveLength(1);
    const second = tap('top');
    const third = tap();
    outbox.enqueue(second);
    outbox.enqueue(third);
    expect(sends).toHaveLength(1);
    sends[0].resolve({ results: accept(sends[0].taps), snapshot: null });
    await flush();
    expect(sends).toHaveLength(2);
    expect(sends[1].taps.map((sent) => sent.id)).toEqual([second.id, third.id]);
  });

  it('hands the answer snapshot on before the taps leave the waiting list', async () => {
    const { outbox, sends, order, snapshots } = harness();
    outbox.setOwner('judge-1');
    outbox.enqueue(tap());
    order.length = 0;
    sends[0].resolve({ results: accept(sends[0].taps), snapshot: { revision: 2 } });
    await flush();
    expect(order).toEqual(['snapshot', 'state:0']);
    expect(snapshots).toEqual([{ compUuid: 'comp-1', snapshot: { revision: 2 } }]);
  });

  it('retries after a failure with a growing wait, and a new tap tries at once', async () => {
    const { outbox, sends, advance } = harness();
    outbox.setOwner('judge-1');
    const first = tap();
    outbox.enqueue(first);
    sends[0].reject(new Error('network'));
    await flush();
    expect(outbox.getState().retryAt['category-1']).toBe(2_000);
    advance(999);
    expect(sends).toHaveLength(1);
    advance(1);
    expect(sends).toHaveLength(2);
    expect(sends[1].taps.map((sent) => sent.id)).toEqual([first.id]);
    sends[1].reject(new Error('network'));
    await flush();
    expect(outbox.getState().failures['category-1']).toBe(2);
    const second = tap();
    outbox.enqueue(second);
    expect(sends).toHaveLength(3);
    expect(sends[2].taps.map((sent) => sent.id)).toEqual([first.id, second.id]);
  });

  it('saves a refused tap in the history, and a dismissal with it, so a relaunch shows the same', async () => {
    const { outbox, sends, storage } = harness();
    outbox.setOwner('judge-1');
    const counted = tap();
    const refused = tap('top');
    outbox.enqueue(counted);
    outbox.enqueue(refused);
    sends[0].resolve({ results: accept(sends[0].taps), snapshot: null });
    await flush();
    sends[1].resolve({
      results: [{ id: refused.id, accepted: false, seq: null, reason: 'already_topped' }],
      snapshot: null,
    });
    await flush();
    expect(parseOutbox<Base>(storage.get('judge-1'))?.history.map((record) => record.outcome)).toEqual([
      'counted',
      'refused',
    ]);
    outbox.dismissRefusal(refused.id);
    expect(parseOutbox<Base>(storage.get('judge-1'))?.history[1]).toMatchObject({ id: refused.id, dismissed: true });
  });

  it('stops on a refused batch until flushed', async () => {
    const { outbox, sends, advance } = harness();
    outbox.setOwner('judge-1');
    outbox.enqueue(tap());
    sends[0].reject(new Error('forbidden'));
    await flush();
    expect(outbox.getState().blocked).toEqual({ 'category-1': 'refused' });
    outbox.enqueue(tap());
    advance(60_000);
    expect(sends).toHaveLength(1);
    outbox.flush('category-1');
    expect(sends).toHaveLength(2);
    expect(sends[1].taps).toHaveLength(2);
  });

  it('keeps scoring another comp while one category is turned down', async () => {
    const { outbox, sends } = harness();
    outbox.setOwner('judge-1');
    outbox.enqueue(tap());
    sends[0].reject(new Error('forbidden'));
    await flush();
    const other = tap('top', 'category-2');
    outbox.enqueue(other);
    expect(sends).toHaveLength(2);
    expect(sends[1].categoryUuid).toBe('category-2');
    sends[1].resolve({ results: accept(sends[1].taps), snapshot: null });
    await flush();
    expect(outbox.getState().waiting.map((waiting) => waiting.categoryUuid)).toEqual(['category-1']);
  });

  it('finishes a batch even when the snapshot cache throws', async () => {
    const { outbox, sends, breakSnapshots } = harness();
    outbox.setOwner('judge-1');
    outbox.enqueue(tap());
    breakSnapshots();
    sends[0].resolve({ results: accept(sends[0].taps), snapshot: { revision: 2 } });
    await flush();
    expect(outbox.getState().inFlight).toBeNull();
    expect(outbox.getState().history.map((record) => record.outcome)).toEqual(['counted']);
  });

  it('copies saved text it can not read aside before writing over it', () => {
    const { outbox, storage, unreadable } = harness();
    storage.set('judge-1', '{"version":2}');
    outbox.setOwner('judge-1');
    expect(unreadable).toEqual(['{"version":2}']);
    expect(outbox.getState().waiting).toEqual([]);
  });

  it('wakes from a wait at once but leaves a refused block alone', async () => {
    const { outbox, sends } = harness();
    outbox.setOwner('judge-1');
    outbox.enqueue(tap());
    sends[0].reject(new Error('network'));
    await flush();
    outbox.wake();
    expect(sends).toHaveLength(2);
    sends[1].reject(new Error('forbidden'));
    await flush();
    outbox.wake();
    expect(sends).toHaveLength(2);
  });

  it('keeps taps across sign-out and sends them again for the same account', async () => {
    const { outbox, sends, storage } = harness();
    outbox.setOwner('judge-1');
    const first = tap();
    outbox.enqueue(first);
    outbox.setOwner(null);
    expect(outbox.getState().waiting).toEqual([]);
    // The answer to the old send lands after sign-out: dropped, the tap stays saved.
    sends[0].resolve({ results: accept(sends[0].taps), snapshot: { revision: 2 } });
    await flush();
    expect(storage.get('judge-1')).toContain(first.id);
    outbox.setOwner('judge-2');
    expect(outbox.getState().waiting).toEqual([]);
    expect(sends).toHaveLength(1);
    outbox.setOwner('judge-1');
    expect(outbox.getState().waiting.map((waiting) => waiting.id)).toEqual([first.id]);
    expect(sends).toHaveLength(2);
    expect(sends[1].taps.map((sent) => sent.id)).toEqual([first.id]);
  });

  it('restores the pin and the waiting taps after a relaunch', () => {
    const first = harness();
    first.outbox.setOwner('judge-1');
    const sent = tap();
    first.outbox.enqueue(sent);
    // The app dies with the send unanswered.
    const second = harness();
    second.storage.set('judge-1', first.storage.get('judge-1')!);
    second.setBase({ revision: 9 });
    second.outbox.setOwner('judge-1');
    expect(second.outbox.getState().pinned).toEqual({ 'category-1': { revision: 1 } });
    expect(second.sends[0].taps.map((resent) => resent.id)).toEqual([sent.id]);
  });

  it('discards one category of waiting taps when the judge chooses to', () => {
    const { outbox, sends } = harness();
    outbox.setOwner('judge-1');
    outbox.enqueue(tap());
    sends[0].reject(new Error('forbidden'));
    return flush().then(() => {
      outbox.discard('category-1');
      expect(outbox.getState().waiting).toEqual([]);
      expect(outbox.getState().history.map((record) => record.outcome)).toEqual(['discarded']);
    });
  });
});
