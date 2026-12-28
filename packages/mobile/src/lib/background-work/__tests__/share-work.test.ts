import { describe, expect, it, vi } from 'vitest';
import { mergedFraction, mergedTransfer, mergedWords, shareWork, type NativeWork } from '../share-work';

function fakeNative() {
  let answer: (isBegun: boolean) => void = () => {};
  const expired = new Set<() => void>();
  const native = {
    isAvailable: vi.fn(() => true),
    begin: vi.fn<NativeWork['begin']>(
      () =>
        new Promise<boolean>((resolve) => {
          answer = resolve;
        }),
    ),
    update: vi.fn<NativeWork['update']>(),
    end: vi.fn<NativeWork['end']>(),
    onExpired: (listener: () => void) => {
      expired.add(listener);
      return () => expired.delete(listener);
    },
  };
  return {
    native,
    answer: async (isBegun: boolean) => {
      answer(isBegun);
      await Promise.resolve();
      await Promise.resolve();
    },
    expire: () => expired.forEach((listener) => listener()),
  };
}

const posting = { title: 'Posting to Boardsesh', subtitle: 'Posting 1 of 2 · 10%' };
const scanning = { title: 'Checking your videos', subtitle: '3 of 12 checked' };

describe('one card for every kind of work', () => {
  it('says what one source says, and both lines under the first title for two', () => {
    expect(mergedWords([{ ...posting, fraction: 0 }])).toEqual(posting);
    expect(
      mergedWords([
        { ...scanning, fraction: 0 },
        { ...posting, fraction: 0 },
      ]),
    ).toEqual({
      title: 'Checking your videos',
      subtitle: '3 of 12 checked · Posting 1 of 2 · 10%',
    });
    expect(mergedFraction([])).toBe(0);
    expect(
      mergedFraction([
        { ...posting, fraction: 0.5 },
        { ...scanning, fraction: 0.25 },
      ]),
    ).toBe(0.375);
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

  it('asks the system once, and a second source joins the task that runs', async () => {
    const { native, answer } = fakeNative();
    const shared = shareWork(native);
    const postingWork = shared.source('posting');
    const scanWork = shared.source('scan');
    const first = postingWork.begin({ ...posting, channel: 'Video posts', transfer: { total: null, sent: 0 } });
    await answer(true);
    await expect(first).resolves.toBe(true);
    expect(native.begin).toHaveBeenCalledWith({
      ...posting,
      channel: 'Video posts',
      transfer: { total: null, sent: 0 },
    });
    await expect(scanWork.begin(scanning)).resolves.toBe(true);
    expect(native.begin).toHaveBeenCalledTimes(1);
    expect(native.update).toHaveBeenLastCalledWith({
      fraction: 0,
      transfer: { total: null, sent: 0 },
      title: posting.title,
      subtitle: `${posting.subtitle} · ${scanning.subtitle}`,
    });
  });

  it('keeps the task until the last source is done, and ends it as not done when one was not', async () => {
    const { native, answer } = fakeNative();
    const shared = shareWork(native);
    const postingWork = shared.source('posting');
    const scanWork = shared.source('scan');
    const first = scanWork.begin(scanning);
    const joined = postingWork.begin(posting);
    await answer(true);
    await expect(first).resolves.toBe(true);
    await expect(joined).resolves.toBe(true);
    scanWork.update({ ...scanning, fraction: 0.5 });
    expect(native.update).toHaveBeenLastCalledWith(expect.objectContaining({ fraction: 0.25 }));
    scanWork.end(false);
    expect(native.end).not.toHaveBeenCalled();
    expect(native.update).toHaveBeenLastCalledWith(expect.objectContaining(posting));
    postingWork.end(true);
    expect(native.end).toHaveBeenCalledWith(false);
    // An end from a source that is not on the card changes nothing.
    scanWork.end(true);
    expect(native.end).toHaveBeenCalledTimes(1);
  });

  it('ends a task that every source left before the system handed it over', async () => {
    const { native, answer } = fakeNative();
    const scanWork = shareWork(native).source('scan');
    const asked = scanWork.begin(scanning);
    scanWork.end(true);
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
    expire();
    expect(scanStopped).toHaveBeenCalledTimes(1);
    expect(postingStopped).not.toHaveBeenCalled();
    // A new request after that asks the system again.
    void shared.source('posting').begin(posting);
    expect(native.begin).toHaveBeenCalledTimes(2);
  });
});
