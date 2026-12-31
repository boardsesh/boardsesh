import { describe, expect, it, vi } from 'vitest';
import { cardProgress } from '../card-progress';
import {
  mergedTaps,
  mergedTransfer,
  mergedWords,
  shareWork,
  type ActionKind,
  type ExpiredReason,
  type NativeWork,
} from '../share-work';

function fakeNative() {
  let answer: (isBegun: boolean) => void = () => {};
  const expired = new Set<(reason: ExpiredReason) => void>();
  const expiring = new Set<(reason: ExpiredReason) => void | Promise<void>>();
  const tapped = new Set<(action: ActionKind) => void>();
  const native = {
    isAvailable: vi.fn<NativeWork['isAvailable']>(() => true),
    begin: vi.fn<NativeWork['begin']>(
      () =>
        new Promise<boolean>((resolve) => {
          answer = resolve;
        }),
    ),
    update: vi.fn<NativeWork['update']>(),
    end: vi.fn<NativeWork['end']>(),
    // One task for every kind of work, as on iOS. share-work-keepers.test.ts has Android's two.
    keeperOf: () => 'running' as const,
    onKeeperChange: () => () => {},
    retry: () => {},
    onExpired: (listener: (reason: ExpiredReason) => void) => {
      expired.add(listener);
      return () => expired.delete(listener);
    },
    onExpiring: (listener: (reason: ExpiredReason) => void | Promise<void>) => {
      expiring.add(listener);
      return () => expiring.delete(listener);
    },
    onAction: (listener: (action: ActionKind) => void) => {
      tapped.add(listener);
      return () => tapped.delete(listener);
    },
  };
  return {
    native,
    answer: async (isBegun: boolean) => {
      answer(isBegun);
      for (let tick = 0; tick < 4; tick += 1) {
        await Promise.resolve();
      }
    },
    expire: (reason: ExpiredReason = 'system') => expired.forEach((listener) => listener(reason)),
    /** Settles once every source has saved how far it got. */
    expiring: (reason: ExpiredReason) => Promise.all([...expiring].map(async (listener) => listener(reason))),
    tap: (action: ActionKind) => tapped.forEach((listener) => listener(action)),
  };
}

const posting = { title: 'Posting to Boardsesh', subtitle: 'Posting 1 of 2 · 10%' };
const scanning = { title: 'Checking your videos', subtitle: '3 of 12 checked' };
const lastFraction = (native: ReturnType<typeof fakeNative>['native']) => native.update.mock.lastCall?.[0].fraction;

describe('how far the shared card is', () => {
  it('keeps what was shown when a source joins at 90%, and moves on after one leaves', () => {
    const progress = cardProgress();
    const shown: number[] = [];
    shown.push(progress.look(new Map([['posting', 0.9]])));
    progress.rebase(
      new Map([
        ['posting', 0.9],
        ['scan', 0],
      ]),
    );
    shown.push(
      progress.look(
        new Map([
          ['posting', 0.9],
          ['scan', 0],
        ]),
      ),
    );
    shown.push(
      progress.look(
        new Map([
          ['posting', 0.95],
          ['scan', 0.5],
        ]),
      ),
    );
    progress.rebase(new Map([['scan', 0.5]]));
    shown.push(progress.look(new Map([['scan', 0.5]])));
    shown.push(progress.look(new Map([['scan', 0.75]])));
    shown.push(progress.look(new Map([['scan', 1]])));
    expect(shown.map((fraction) => Math.round(fraction * 10_000) / 10_000)).toEqual([0.9, 0.9, 0.95, 0.95, 0.975, 1]);
  });

  it('stands still when others come and go next to a source at its end', () => {
    const progress = cardProgress();
    const alone = new Map([
      ['posting', 1],
      ['scan', 0.1],
    ]);
    const joined = new Map([...alone, ['another', 0.3] as const]);
    expect(progress.look(alone)).toBeCloseTo(0.55);
    for (const fractions of [joined, alone, joined, alone]) {
      progress.rebase(fractions);
      expect(progress.look(fractions)).toBeCloseTo(0.55);
    }
  });

  it('never goes back, whatever the sources say', () => {
    const progress = cardProgress();
    let before = 0;
    for (const fraction of [0.2, 0.1, Number.NaN, 0.5, -1, 0.4, 2, 0.3]) {
      const now = progress.look(new Map([['posting', fraction]]));
      expect(now).toBeGreaterThanOrEqual(before);
      expect(now).toBeLessThanOrEqual(1);
      before = now;
    }
    progress.reset();
    expect(progress.look(new Map([['scan', 0.1]]))).toBe(0.1);
  });
});

describe('one card for every kind of work', () => {
  it('says what one source says, and both lines under the first title for two', () => {
    expect(mergedWords([{ ...posting, fraction: 0 }])).toEqual(posting);
    expect(
      mergedWords([
        { ...scanning, fraction: 0 },
        { ...posting, fraction: 0 },
      ]),
    ).toEqual({ title: 'Checking your videos', subtitle: '3 of 12 checked · Posting 1 of 2 · 10%' });
  });

  it('counts the bytes of the sources that send any', () => {
    expect(mergedTransfer([{ ...scanning, fraction: 0 }])).toBeUndefined();
    expect(
      mergedTransfer([
        { ...posting, fraction: 0, transfer: { total: 100, sent: 10 } },
        { ...scanning, fraction: 0 },
      ]),
    ).toEqual({ total: 100, sent: 10 });
    expect(
      mergedTransfer([
        { ...posting, fraction: 0, transfer: { total: null, sent: 10 } },
        { ...posting, fraction: 0, transfer: { total: 5, sent: 1 } },
      ]),
    ).toEqual({ total: null, sent: 11 });
  });

  it('keeps the app running for posting only while posting is on the card', async () => {
    const { native, answer } = fakeNative();
    const shared = shareWork(native);
    const postingWork = shared.source('posting');
    const scanWork = shared.source('scan');
    const asked = scanWork.begin(scanning);
    expect(scanWork.isBeginning()).toBe(true);
    await answer(true);
    await expect(asked).resolves.toBe(true);
    // The scan holds the card: posting is not kept running, so its uploads hold as with the app away.
    expect(scanWork.isOnCard()).toBe(true);
    expect(scanWork.isBeginning()).toBe(false);
    expect(postingWork.isOnCard()).toBe(false);
    // Posting joins the task that runs, with no new request, and the card says so.
    const heard = vi.fn();
    postingWork.onCardChange(heard);
    await expect(
      postingWork.begin({ ...posting, channel: 'In progress', transfer: { total: null, sent: 0 } }),
    ).resolves.toBe(true);
    expect(native.begin).toHaveBeenCalledTimes(1);
    expect(postingWork.isOnCard()).toBe(true);
    expect(heard).toHaveBeenCalled();
    expect(native.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: scanning.title, subtitle: `${scanning.subtitle} · ${posting.subtitle}` }),
    );
    // The scan ends: the task stays for posting.
    scanWork.end(true);
    expect(native.end).not.toHaveBeenCalled();
    expect(postingWork.isOnCard()).toBe(true);
    expect(scanWork.isOnCard()).toBe(false);
    postingWork.end(true);
    expect(native.end).toHaveBeenCalledWith(true);
    expect(postingWork.isOnCard()).toBe(false);
  });

  it('ends as done when the sources on it at the end were, whatever paused before', async () => {
    const { native, answer } = fakeNative();
    const shared = shareWork(native);
    const postingWork = shared.source('posting');
    const scanWork = shared.source('scan');
    const first = scanWork.begin(scanning);
    await answer(true);
    await first;
    await postingWork.begin(posting);
    // The scan paused for heat: not done. Posting then finishes every video.
    scanWork.end(false);
    postingWork.end(true);
    expect(native.end).toHaveBeenCalledWith(true);
    // A later task that ends with a failure says so.
    const again = postingWork.begin(posting);
    await answer(true);
    await again;
    postingWork.end(false);
    expect(native.end).toHaveBeenLastCalledWith(false);
  });

  it('shows no step back when a source joins or leaves', async () => {
    const { native, answer } = fakeNative();
    const shared = shareWork(native);
    const postingWork = shared.source('posting');
    const scanWork = shared.source('scan');
    const asked = postingWork.begin(posting);
    await answer(true);
    await asked;
    postingWork.update({ ...posting, fraction: 0.9 });
    expect(lastFraction(native)).toBeCloseTo(0.9);
    await scanWork.begin(scanning);
    expect(lastFraction(native)).toBeCloseTo(0.9);
    scanWork.update({ ...scanning, fraction: 0.5 });
    expect(lastFraction(native)).toBeCloseTo(0.925);
    postingWork.end(true);
    scanWork.update({ ...scanning, fraction: 1 });
    expect(lastFraction(native)).toBeCloseTo(1);
  });

  it('ends a task that every source left before the system handed it over', async () => {
    const { native, answer } = fakeNative();
    const scanWork = shareWork(native).source('scan');
    const asked = scanWork.begin(scanning);
    scanWork.end(true);
    expect(scanWork.isBeginning()).toBe(false);
    await answer(true);
    await expect(asked).resolves.toBe(false);
    expect(native.end).toHaveBeenCalledWith(true);
  });

  it('says no to every source that waited when the system says no', async () => {
    const { native, answer } = fakeNative();
    const shared = shareWork(native);
    const first = shared.source('posting').begin(posting);
    const second = shared.source('scan').begin(scanning);
    await answer(false);
    await expect(first).resolves.toBe(false);
    await expect(second).resolves.toBe(false);
    expect(shared.source('scan').isBeginning()).toBe(false);
    shared.source('scan').update({ ...scanning, fraction: 1 });
    expect(native.update).not.toHaveBeenCalled();
  });

  it('tells only the sources on the card that the system stopped it', async () => {
    const { native, answer, expire } = fakeNative();
    const shared = shareWork(native);
    const postingStopped = vi.fn();
    const scanStopped = vi.fn();
    shared.source('posting').onExpired(postingStopped);
    shared.source('scan').onExpired(scanStopped);
    const asked = shared.source('scan').begin(scanning);
    await answer(true);
    await asked;
    expire('heat');
    expect(scanStopped.mock.calls).toEqual([['heat']]);
    expect(postingStopped).not.toHaveBeenCalled();
    expect(shared.source('scan').isOnCard()).toBe(false);
    // A new request after that asks the system again.
    void shared.source('posting').begin(posting);
    expect(native.begin).toHaveBeenCalledTimes(2);
  });

  it('keeps where a tap leads and the button through updates that leave them out', async () => {
    const { native, answer } = fakeNative();
    const postingWork = shareWork(native).source('posting');
    const pause = { kind: 'pause', label: 'Pause' } as const;
    const asked = postingWork.begin({ ...posting, tapUrl: 'com.boardsesh.app://my-attempts', action: pause });
    expect(native.begin).toHaveBeenCalledWith(
      expect.objectContaining({ tapUrl: 'com.boardsesh.app://my-attempts', action: pause }),
    );
    await answer(true);
    await asked;
    postingWork.update({ ...posting, fraction: 0.2 });
    expect(native.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ tapUrl: 'com.boardsesh.app://my-attempts', action: pause }),
    );
    // Asking again while it is on the card keeps them too.
    await postingWork.begin(posting);
    expect(native.begin).toHaveBeenCalledTimes(1);
    expect(native.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ tapUrl: 'com.boardsesh.app://my-attempts', action: pause }),
    );
    postingWork.update({ ...posting, fraction: 0.3, action: null, tapUrl: 'com.boardsesh.app://you' });
    expect(native.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ tapUrl: 'com.boardsesh.app://you', action: null }),
    );
  });

  it('no longer leads a tap to the place of a source that left', async () => {
    const { native, answer } = fakeNative();
    const shared = shareWork(native);
    const asked = shared.source('posting').begin({ ...posting, tapUrl: 'com.boardsesh.app://my-attempts' });
    await answer(true);
    await asked;
    await shared.source('scan').begin(scanning);
    shared.source('posting').end(true);
    expect(native.update).toHaveBeenLastCalledWith(expect.objectContaining({ tapUrl: null }));
  });

  it('leads a tap to the first source with a place to go, and shows a button only when all have the same', () => {
    const stop = { kind: 'stop', label: 'Stop' } as const;
    const plain = { ...scanning, fraction: 0 };
    expect(mergedTaps([])).toEqual({ tapUrl: null, action: null });
    expect(mergedTaps([plain, { ...posting, fraction: 0, tapUrl: 'a', action: stop }])).toEqual({
      tapUrl: 'a',
      action: null,
    });
    expect(mergedTaps([{ ...plain, action: stop }, plain]).action).toBeNull();
    expect(
      mergedTaps([
        { ...plain, action: stop },
        { ...plain, action: { ...stop, label: 'Halt' } },
      ]).action,
    ).toBe(stop);
    expect(
      mergedTaps([
        { ...plain, action: stop },
        { ...plain, action: { ...stop, kind: 'pause' } },
      ]).action,
    ).toBeNull();
  });

  it('waits for every source on the card to save before the app is let go, even when one fails', async () => {
    const { native, answer, expiring, tap } = fakeNative();
    const shared = shareWork(native);
    const heard: string[] = [];
    let saved = () => {};
    shared.source('scan').onExpiring(() => {
      throw new Error('disk');
    });
    shared.source('posting').onExpiring((reason) => {
      heard.push(`posting saves: ${reason}`);
      return new Promise<void>((resolve) => (saved = resolve));
    });
    shared.source('other').onExpiring(() => void heard.push('other'));
    shared.source('posting').onAction((action) => heard.push(`posting: ${action}`));
    shared.source('other').onAction(() => heard.push('other'));
    const asked = shared.source('scan').begin(scanning);
    void shared.source('posting').begin(posting);
    await answer(true);
    await asked;
    tap('pause');
    // A tap ends nothing: the source decides.
    expect(native.end).not.toHaveBeenCalled();
    const settled = vi.fn();
    const all = expiring('network').then(settled);
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();
    saved();
    await all;
    expect(heard).toEqual(['posting: pause', 'posting saves: network']);
  });
});
