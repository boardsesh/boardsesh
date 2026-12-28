// The JS side of modules/background-work. A browser, iOS below 26, Android below 14 and binaries from before the
// module must see no change at all: every call says no and nothing reaches a native side.

import { afterEach, describe, expect, it, vi } from 'vitest';

type Native = {
  isAvailable: () => boolean;
  canUseGpu: () => boolean;
  isRunning: () => boolean;
  begin: (title: string, subtitle: string, ...onAndroid: [] | [string, number]) => Promise<number>;
  update: (
    fraction: number,
    title: string | null,
    subtitle: string | null,
    ...onAndroid: [] | [number, number]
  ) => void;
  end: (succeeded: boolean) => void;
  addListener: (event: string, listener: (expired: { id: number }) => void) => { remove(): void };
};

const phone = vi.hoisted(() => ({
  os: 'ios',
  native: null as Native | null,
  asked: [] as string[],
  expire: null as ((expired: { id: number }) => void) | null,
  headless: new Map<string, () => (data: unknown) => Promise<void>>(),
}));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return phone.os;
    },
  },
  AppRegistry: {
    registerHeadlessTask: (key: string, provider: () => (data: unknown) => Promise<void>) => {
      phone.headless.set(key, provider);
    },
  },
}));
vi.mock('expo-modules-core', () => ({
  requireOptionalNativeModule: (name: string) => {
    phone.asked.push(name);
    return phone.native;
  },
}));

const nativeOn = (canRun: boolean, gpu = true): Native => ({
  isAvailable: () => canRun,
  canUseGpu: () => gpu,
  isRunning: () => true,
  begin: vi.fn(async () => 1),
  update: vi.fn(),
  end: vi.fn(),
  addListener: (_event, listener) => {
    phone.expire = listener;
    return { remove: () => {} };
  },
});

// By its folder, which the test alias for the stub does not match.
const load = () => import('../../../modules/background-work/src');

afterEach(() => {
  vi.resetModules();
  phone.native = null;
  phone.asked = [];
  phone.expire = null;
  phone.os = 'ios';
  phone.headless.clear();
});

describe('keeping the app running', () => {
  it.each([
    ['Android below 14', 'android', true],
    ['a browser', 'web', true],
    ['an iPhone below iOS 26', 'ios', false],
  ] as const)('does nothing on %s', async (_, os, hasNative) => {
    phone.os = os;
    const native = nativeOn(false);
    phone.native = hasNative ? native : null;
    const work = await load();
    const heard = vi.fn();
    work.onRunningChange(heard);
    expect(work.isAvailable()).toBe(false);
    await expect(work.begin({ title: 'Posting to Boardsesh', subtitle: 'Getting your video ready' })).resolves.toBe(
      false,
    );
    work.update({ fraction: 0.5 });
    work.end(true);
    expect([work.isRunning(), work.canUseGpu()]).toEqual([false, false]);
    expect(heard).not.toHaveBeenCalled();
    expect(native.begin).not.toHaveBeenCalled();
    expect(native.update).not.toHaveBeenCalled();
    expect(native.end).not.toHaveBeenCalled();
    // A browser never even looks for it.
    expect(phone.asked).toEqual(os === 'web' ? [] : ['BoardseshBackgroundWork']);
  });

  it('does nothing in a binary from before the module', async () => {
    const work = await load();
    expect(work.isAvailable()).toBe(false);
    await expect(work.begin({ title: 'a', subtitle: 'b' })).resolves.toBe(false);
    expect(work.isRunning()).toBe(false);
  });

  it('runs one task on iOS 26, and stops being kept running when the system says so', async () => {
    const native = nativeOn(true);
    phone.native = native;
    const work = await load();
    const heard = vi.fn();
    const expired = vi.fn();
    work.onRunningChange(heard);
    work.onExpired(expired);
    expect(work.isAvailable()).toBe(true);
    expect(work.isRunning()).toBe(false);
    await expect(work.begin({ title: 'Posting to Boardsesh', subtitle: 'Uploading 1 of 3' })).resolves.toBe(true);
    expect(native.begin).toHaveBeenCalledWith('Posting to Boardsesh', 'Uploading 1 of 3');
    expect([work.isRunning(), work.canUseGpu()]).toEqual([true, true]);
    // iOS takes no bytes: its functions refuse extra arguments.
    work.update({ fraction: 0.4, subtitle: 'Uploading 1 of 3 · 40%', transfer: { total: 10, sent: 4 } });
    expect(native.update).toHaveBeenCalledWith(0.4, null, 'Uploading 1 of 3 · 40%');
    // An old task that ended late is not this one.
    phone.expire?.({ id: 7 });
    expect([work.isRunning(), expired.mock.calls.length]).toEqual([true, 0]);
    phone.expire?.({ id: 1 });
    expect(work.isRunning()).toBe(false);
    expect(expired).toHaveBeenCalledTimes(1);
    expect(heard).toHaveBeenCalledTimes(2);
    // Said twice, it is still one stop.
    phone.expire?.({ id: 1 });
    expect(expired).toHaveBeenCalledTimes(1);
    expect(heard).toHaveBeenCalledTimes(2);
    // Nothing more goes to a task that is over.
    work.end(true);
    expect(native.end).not.toHaveBeenCalled();
  });

  // The system can stop a task on a queue of its own right after handing it over, before JS has heard its number.
  it('says no for a task that the system stopped before JS heard its number', async () => {
    const native = nativeOn(true);
    let handOver: (task: number) => void = () => {};
    native.begin = () => new Promise<number>((resolve) => (handOver = resolve));
    phone.native = native;
    const work = await load();
    const heard = vi.fn();
    const expired = vi.fn();
    work.onRunningChange(heard);
    work.onExpired(expired);
    const begun = work.begin({ title: 'a', subtitle: 'b' });
    phone.expire?.({ id: 1 });
    handOver(1);
    await expect(begun).resolves.toBe(false);
    expect([work.isRunning(), work.canUseGpu()]).toEqual([false, false]);
    expect(heard).not.toHaveBeenCalled();
    // Nobody heard it was running, so nobody needs to hear that it stopped.
    expect(expired).not.toHaveBeenCalled();
    work.end(true);
    expect(native.end).not.toHaveBeenCalled();

    // The next task is another number, and runs.
    const next = work.begin({ title: 'a', subtitle: 'c' });
    handOver(2);
    await expect(next).resolves.toBe(true);
    expect(work.isRunning()).toBe(true);
  });

  it('says no to a second ask answered by a task that stopped meanwhile', async () => {
    const native = nativeOn(true);
    const answers: ((task: number) => void)[] = [];
    native.begin = () => new Promise<number>((resolve) => answers.push(resolve));
    phone.native = native;
    const work = await load();
    const first = work.begin({ title: 'a', subtitle: 'b' });
    answers.shift()?.(1);
    await expect(first).resolves.toBe(true);
    // While one runs, a new ask is answered with its number at once. The stop can overtake that answer.
    const again = work.begin({ title: 'a', subtitle: 'c' });
    phone.expire?.({ id: 1 });
    answers.shift()?.(1);
    await expect(again).resolves.toBe(false);
    expect(work.isRunning()).toBe(false);
  });

  it('does not revive an iOS task that expired before its handover reached JavaScript', async () => {
    const native = nativeOn(true);
    phone.native = native;
    const work = await load();
    const heard = vi.fn();
    work.onRunningChange(heard);
    native.begin = async () => {
      phone.expire?.({ id: 3 });
      return 3;
    };
    native.isRunning = () => false;
    await expect(work.begin({ title: 'Checking', subtitle: '0 of 10' })).resolves.toBe(false);
    expect(work.isRunning()).toBe(false);
    expect(heard).not.toHaveBeenCalled();
    work.update({ fraction: 0.5 });
    expect(native.update).not.toHaveBeenCalled();
    native.begin = async () => 4;
    native.isRunning = () => true;
    await expect(work.begin({ title: 'Checking', subtitle: '0 of 10' })).resolves.toBe(true);
    work.end(true);
  });

  it('says no when the system did not hand a task over', async () => {
    const native = nativeOn(true);
    native.begin = async () => 0;
    phone.native = native;
    const work = await load();
    const heard = vi.fn();
    work.onRunningChange(heard);
    await expect(work.begin({ title: 'a', subtitle: 'b' })).resolves.toBe(false);
    expect([work.isRunning(), work.canUseGpu()]).toEqual([false, false]);
    expect(heard).not.toHaveBeenCalled();
  });

  it('says no when the bridge breaks', async () => {
    const native = nativeOn(true);
    native.begin = async () => {
      throw new Error('bridge');
    };
    phone.native = native;
    const work = await load();
    await expect(work.begin({ title: 'a', subtitle: 'b' })).resolves.toBe(false);
    expect(work.isRunning()).toBe(false);
  });

  it('runs a job on Android 14, without the GPU, and holds JavaScript timers until it is over', async () => {
    phone.os = 'android';
    const native = nativeOn(true, false);
    phone.native = native;
    const work = await load();
    const holdTimers = phone.headless.get('BoardseshBackgroundWork');
    expect(holdTimers).toBeDefined();
    expect(work.keepsCutGoing()).toBe(false);
    await expect(
      work.begin({
        title: 'Posting to Boardsesh',
        subtitle: 'Posting your video',
        channel: 'Video posts',
        transfer: { total: null, sent: 0 },
      }),
    ).resolves.toBe(true);
    expect(native.begin).toHaveBeenCalledWith('Posting to Boardsesh', 'Posting your video', 'Video posts', -1);
    work.update({ fraction: 0.5, transfer: { total: 1000, sent: 400 } });
    work.update({ fraction: 0.6 });
    expect(vi.mocked(native.update).mock.calls).toEqual([
      [0.5, null, null, 1000, 400],
      [0.6, null, null, -1, -1],
    ]);
    // No GPU on Android, and none needed: the cut goes on while the job keeps the process.
    expect([work.isRunning(), work.canUseGpu(), work.keepsCutGoing()]).toEqual([true, false, true]);

    // The native side starts the task when the system starts the job. It waits until the job is over.
    const released = vi.fn();
    void holdTimers?.()({}).then(released);
    await Promise.resolve();
    expect(released).not.toHaveBeenCalled();
    work.end(true);
    await vi.waitFor(() => expect(released).toHaveBeenCalledTimes(1));
    expect(native.end).toHaveBeenCalledWith(true);

    // A stop from the system lets it go as well.
    await work.begin({ title: 'a', subtitle: 'b' });
    const releasedAgain = vi.fn();
    void holdTimers?.()({}).then(releasedAgain);
    phone.expire?.({ id: 1 });
    await vi.waitFor(() => expect(releasedAgain).toHaveBeenCalledTimes(1));
    expect(work.isRunning()).toBe(false);
  });

  it('lets the timers go at once when the job was over before the task reached JavaScript', async () => {
    phone.os = 'android';
    const native = nativeOn(true, false);
    let answer = (_task: number) => {};
    native.begin = vi.fn(() => new Promise<number>((resolve) => (answer = resolve)));
    phone.native = native;
    const work = await load();
    const holdTimers = phone.headless.get('BoardseshBackgroundWork');

    // Started before the answer reached JavaScript: it belongs to the request and waits.
    const asking = work.begin({ title: 'a', subtitle: 'b' });
    const held = vi.fn();
    void holdTimers?.()({}).then(held);
    answer(1);
    await asking;
    await Promise.resolve();
    expect(held).not.toHaveBeenCalled();
    work.end(true);
    await vi.waitFor(() => expect(held).toHaveBeenCalledTimes(1));

    // Over before it arrived: nothing to wait for.
    const late = vi.fn();
    void holdTimers?.()({}).then(late);
    await vi.waitFor(() => expect(late).toHaveBeenCalledTimes(1));
  });

  it('registers no headless task on iOS, and keeps a cut going there only with the GPU', async () => {
    phone.native = nativeOn(true, false);
    const work = await load();
    expect(phone.headless.size).toBe(0);
    await work.begin({ title: 'a', subtitle: 'b' });
    expect([work.isRunning(), work.keepsCutGoing()]).toEqual([true, false]);
    work.end(true);
    phone.native = nativeOn(true, true);
    vi.resetModules();
    const withGpu = await load();
    await withGpu.begin({ title: 'a', subtitle: 'b' });
    expect(withGpu.keepsCutGoing()).toBe(true);
  });
});
