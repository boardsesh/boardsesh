// The JS side of modules/background-work, including clients without native support for the requested mode.

import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

type Told = { id: number; reason?: string; action?: string };
type Native = {
  isAvailable: () => boolean;
  isLocalAvailable?: () => boolean;
  keepers?: () => { running: string[]; starting: string[] };
  retry?: () => void;
  canUseGpu: () => boolean;
  isRunning: () => boolean;
  begin: (request: Record<string, unknown>) => Promise<number>;
  update: (fraction: number, change: Record<string, unknown>) => void;
  end: (succeeded: boolean) => void;
  flushed: (id: number) => void;
  ensureDoneChannel?: (name: string) => void;
  addListener: (event: string, listener: (told: Told) => void) => { remove(): void };
};

const phone = vi.hoisted(() => ({
  os: 'ios',
  native: null as Native | null,
  asked: [] as string[],
  listeners: new Map<string, (told: Told) => void>(),
  expire: (told: Told) => phone.listeners.get('onExpired')?.(told),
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
  flushed: vi.fn(),
  addListener: (event, listener) => {
    phone.listeners.set(event, listener);
    return { remove: () => {} };
  },
});

// By its folder, which the test alias for the stub does not match.
const load = () => import('../../../modules/background-work/src');

afterEach(() => {
  vi.resetModules();
  phone.native = null;
  phone.asked = [];
  phone.listeners.clear();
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
    expect([work.isAvailable(), work.isAvailable('local')]).toEqual([false, false]);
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
    expect(native.begin).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Posting to Boardsesh', subtitle: 'Uploading 1 of 3' }),
    );
    expect([work.isRunning(), work.canUseGpu()]).toEqual([true, true]);
    work.update({ fraction: 0.4, subtitle: 'Uploading 1 of 3 · 40%', transfer: { total: 10, sent: 4 } });
    // The title it leaves out stays.
    expect(native.update).toHaveBeenCalledWith(
      0.4,
      expect.objectContaining({ title: 'Posting to Boardsesh', subtitle: 'Uploading 1 of 3 · 40%' }),
    );
    // An old task that ended late is not this one.
    phone.expire({ id: 7 });
    expect([work.isRunning(), expired.mock.calls.length]).toEqual([true, 0]);
    phone.expire({ id: 1, reason: 'system' });
    expect(work.isRunning()).toBe(false);
    expect(expired.mock.calls).toEqual([['system']]);
    expect(heard).toHaveBeenCalledTimes(2);
    // Said twice, it is still one stop.
    phone.expire({ id: 1 });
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
    phone.expire({ id: 1 });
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
    phone.expire({ id: 1 });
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
      phone.expire({ id: 3 });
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
        channel: 'In progress',
        tapUrl: 'com.boardsesh.app://my-attempts',
        action: { kind: 'pause', label: 'Pause' },
        transfer: { total: null, sent: 0 },
      }),
    ).resolves.toBe(true);
    const card = {
      title: 'Posting to Boardsesh',
      subtitle: 'Posting your video',
      tapUrl: 'com.boardsesh.app://my-attempts',
      action: 'pause',
      actionLabel: 'Pause',
      channel: null,
      needs: ['transfer'],
    };
    expect(native.begin).toHaveBeenCalledWith({ ...card, channel: 'In progress', totalBytes: -1, sentBytes: 0 });
    work.update({ fraction: 0.5, transfer: { total: 1000, sent: 400 } });
    work.update({ fraction: 0.6, action: null });
    work.update({ fraction: 0.7, tapUrl: 'com.boardsesh.app://you' });
    const withoutButton = { ...card, action: null, actionLabel: null, totalBytes: -1, sentBytes: -1 };
    expect(vi.mocked(native.update).mock.calls).toEqual([
      [0.5, { ...card, totalBytes: 1000, sentBytes: 400 }],
      [0.6, withoutButton],
      [0.7, { ...withoutButton, tapUrl: 'com.boardsesh.app://you' }],
    ]);
    // A transfer-only dev client cannot keep a local import running.
    expect([work.isAvailable('local'), work.keeperOf('local'), work.keeperOf()]).toEqual([false, 'none', 'running']);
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
    phone.expire({ id: 1 });
    await vi.waitFor(() => expect(releasedAgain).toHaveBeenCalledTimes(1));
    expect(work.isRunning()).toBe(false);
  });

  it('runs local work on Android below 14, where a transfer still gets a no', async () => {
    phone.os = 'android';
    const native = nativeOn(false, false);
    native.isLocalAvailable = () => true;
    native.keepers = () => ({ running: ['local'], starting: [] });
    phone.native = native;
    const work = await load();
    expect([work.isAvailable(), work.isAvailable('transfer'), work.isAvailable('local')]).toEqual([false, false, true]);
    await expect(work.begin({ title: 'a', subtitle: 'b' })).resolves.toBe(false);
    expect(native.begin).not.toHaveBeenCalled();
    await expect(work.begin({ title: 'a', subtitle: 'b', needs: ['data'] })).resolves.toBe(true);
    expect(native.begin).toHaveBeenCalledWith(expect.objectContaining({ needs: ['data'] }));
    // An update that says nothing about it keeps what the work needs.
    work.update({ fraction: 0.2 });
    work.update({ fraction: 0.3, needs: ['data', 'transfer'] });
    work.update({ fraction: 0.4 });
    expect(vi.mocked(native.update).mock.calls.map(([, { needs }]) => needs)).toEqual([
      ['data'],
      ['data', 'transfer'],
      ['data', 'transfer'],
    ]);
  });

  it('makes no difference between kinds of work on iOS', async () => {
    const native = nativeOn(true);
    phone.native = native;
    const work = await load();
    expect([work.isAvailable(), work.isAvailable('local')]).toEqual([true, true]);
    await expect(work.begin({ title: 'a', subtitle: 'b', needs: ['data'] })).resolves.toBe(true);
    // Its one task covers both, and there is nothing to ask for again.
    expect([work.keeperOf('transfer'), work.keeperOf('local')]).toEqual(['running', 'running']);
    work.retry();
  });

  it('says for each kind of work on Android whether its own keeper runs', async () => {
    phone.os = 'android';
    let keepers = { running: ['transfer'], starting: ['local'] };
    const native = { ...nativeOn(true, false), isLocalAvailable: () => true, keepers: () => keepers, retry: vi.fn() };
    phone.native = native;
    const work = await load();
    const changed = vi.fn();
    const stopListening = work.onKeeperChange(changed);
    work.retry();
    expect([work.keeperOf('transfer'), native.retry.mock.calls.length]).toEqual(['none', 0]);
    await work.begin({ title: 'a', subtitle: 'b', needs: ['transfer', 'data'] });
    expect([work.keeperOf(), work.keeperOf('local')]).toEqual(['running', 'starting']);
    keepers = { running: ['transfer'], starting: [] };
    phone.listeners.get('onKeepersChange')?.({ id: 1 });
    expect([changed.mock.calls.length, work.keeperOf('local')]).toEqual([1, 'none']);
    work.retry();
    expect(native.retry).toHaveBeenCalledTimes(1);
    // A broken bridge promises nothing.
    native.keepers = () => {
      throw new Error('bridge');
    };
    expect(work.keeperOf('transfer')).toBe('none');
    stopListening();
    phone.listeners.get('onKeepersChange')?.({ id: 1 });
    expect(changed).toHaveBeenCalledTimes(1);
    work.end(true);
    expect(work.keeperOf('transfer')).toBe('none');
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

  it('lets every listener save before it tells the native side to go on, and only for the task that runs', async () => {
    const native = nativeOn(true);
    phone.native = native;
    const work = await load();
    const heard: string[] = [];
    let saved = () => {};
    work.onExpiring(() => {
      throw new Error('disk');
    });
    work.onExpiring((reason) => {
      heard.push(`saving: ${reason}`);
      return new Promise<void>((resolve) => (saved = resolve));
    });
    work.onExpired((reason) => heard.push(`over: ${reason}`));
    const expiring = phone.listeners.get('onExpiring');

    // Stopped before JavaScript heard it was running: nothing to save, so the native side waits for nothing.
    expiring?.({ id: 1, reason: 'system' });
    await vi.waitFor(() => expect(native.flushed).toHaveBeenCalledWith(1));
    expect(heard).toEqual([]);

    native.begin = async () => 2;
    await work.begin({ title: 'a', subtitle: 'b' });
    expect(work.keepsCutGoing()).toBe(true);
    const changed = vi.fn();
    work.onRunningChange(changed);
    expiring?.({ id: 2, reason: 'heat' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(native.flushed).toHaveBeenCalledTimes(1);
    // Over already for anything that would start or go on, and said once.
    expect([work.isRunning(), work.keepsCutGoing(), work.canUseGpu()]).toEqual([false, false, false]);
    expect(changed).toHaveBeenCalledTimes(1);
    work.update({ fraction: 0.9 });
    expect(native.update).not.toHaveBeenCalled();
    saved();
    await vi.waitFor(() => expect(native.flushed).toHaveBeenLastCalledWith(2));
    phone.expire({ id: 2, reason: 'heat' });
    expect(heard).toEqual(['saving: heat', 'over: heat']);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('holds Android timers while a stopped job saves, and lets work that finishes then end it', async () => {
    phone.os = 'android';
    const native = nativeOn(true, false);
    phone.native = native;
    const work = await load();
    await work.begin({ title: 'a', subtitle: 'b' });
    const released = vi.fn();
    void phone.headless.get('BoardseshBackgroundWork')?.()({}).then(released);
    work.onExpiring(() => new Promise<void>(() => {}));
    phone.listeners.get('onExpiring')?.({ id: 1, reason: 'network' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect([work.isRunning(), work.keepsCutGoing(), released.mock.calls.length]).toEqual([false, false, 0]);
    work.end(true);
    expect(native.end).toHaveBeenCalledWith(true);
    await vi.waitFor(() => expect(released).toHaveBeenCalledTimes(1));
  });

  it('only tells of a tap on the button of the task that runs, and ends nothing', async () => {
    phone.os = 'android';
    const native = nativeOn(true, false);
    phone.native = native;
    const work = await load();
    const tapped = vi.fn();
    const stopListening = work.onAction(tapped);
    await work.begin({ title: 'a', subtitle: 'b', action: { kind: 'stop', label: 'Stop' } });
    const tap = phone.listeners.get('onAction');
    tap?.({ id: 7, action: 'stop' });
    expect(tapped).not.toHaveBeenCalled();
    tap?.({ id: 1, action: 'stop' });
    expect(tapped.mock.calls).toEqual([['stop']]);
    expect([work.isRunning(), vi.mocked(native.end).mock.calls.length]).toEqual([true, 0]);
    stopListening();
    tap?.({ id: 1, action: 'stop' });
    expect(tapped).toHaveBeenCalledTimes(1);
  });

  it('names the channel for finished work where there is one, also with nothing running', async () => {
    const without = await load();
    without.ensureDoneChannel('Finished and failed');
    vi.resetModules();
    phone.os = 'android';
    const native = { ...nativeOn(false, false), ensureDoneChannel: vi.fn() };
    phone.native = native;
    const work = await load();
    work.ensureDoneChannel('Finished and failed');
    expect(native.ensureDoneChannel).toHaveBeenCalledWith('Finished and failed');
    // The native side makes the channel under this id.
    const channels = readFileSync(
      new URL(
        '../../../modules/background-work/android/src/main/java/com/boardsesh/backgroundwork/WorkChannels.kt',
        import.meta.url,
      ),
      'utf8',
    );
    expect(channels).toContain(`const val DONE_ID = "${work.DONE_CHANNEL_ID}"`);
    // And the stand-in that other suites get says the same.
    const stub = await import('../../../test/background-work-stub');
    expect(stub.DONE_CHANNEL_ID).toBe(work.DONE_CHANNEL_ID);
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
