import type { TaskState, Tier } from '@boardsesh/long-tasks';
import { describe, expect, it, vi } from 'vitest';
import type { PostStatus } from '../../../video-post/post-queue';
import type { PostView } from '../../../video-post/post-views';
import { createPostingRun } from '../../../video-post/posting-now';
import { fakePhone, launch, NOW } from '../../__tests__/task-fixture';

vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('../../../background-work/shared-work', () => ({ postingWork: {} }));
vi.mock('../../../video-post/cut-goes-on', () => ({ cutGoesOnAway: () => false }));
vi.mock('../../../video-post/use-posting-now', () => ({ postingRun: {} }));
vi.mock('../../../video-post/use-video-posts', () => ({ videoPostActions: {} }));
vi.mock('../../../video-post/video-posts', () => ({ postViews: {}, videoPosts: {} }));

import { connectVideoPosts } from '../video-post';
import type { PostingPhone } from '../video-post-record';

const post = (id: string, status: PostStatus, percent = 0): PostView =>
  ({ id, status, percent, climb: { name: 'Slab day' } }) as unknown as PostView;
const UPLOADING: PostStatus = { kind: 'uploading', safeToLeave: true, pausedWhileAway: false };
const LIVE: PostStatus = { kind: 'live' };
const failedFor = (reason: 'timeout' | 'rules' | 'too-long' | 'removed', canTryAgain = true): PostStatus => ({
  kind: 'failed',
  reason,
  canTryAgain,
});
const NOT_QUEUED: PostStatus = { kind: 'failed', reason: 'not-queued', words: 'Said by the app', canTryAgain: false };
const words = (key: string, count?: number) => ({
  namespace: 'video',
  key,
  ...(count !== undefined && { params: { count } }),
});

/** The engine, with whose videos it has and what it says about them. */
function fakeEngine(first: readonly PostView[] = [], firstOwner: string | null = 'alex') {
  const listeners = new Set<() => void>();
  let views = first;
  let owner = firstOwner;
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const all = () => views;
  const going: Pick<PostingPhone, 'halt' | 'canPause' | 'isPaused'> = { halt: null, canPause: false, isPaused: false };
  const phone = {
    isKeptRunning: true,
    cutGoesOn: false,
    cutWaits: false,
    cutDone: 0,
    isIos: true,
    goesOnAlone: false,
    isMakingCopy: false,
    ...going,
  };
  const tryAgain = vi.fn();
  const discard = vi.fn();
  const pause = { start: vi.fn(), lift: vi.fn() };
  const clock = { at: NOW };
  const io = {
    owner: () => owner,
    views: all,
    run: createPostingRun({ subscribe, views: { all } }),
    phone: () => phone,
    subscribe: [subscribe],
    actions: { tryAgain, discard },
    pause,
    now: () => clock.at,
  };
  const say = async (next: readonly PostView[], nextOwner = owner) => {
    views = next;
    owner = nextOwner;
    listeners.forEach((listener) => listener());
    await Promise.resolve();
  };
  return { io, clock, phone, say, tryAgain, discard, pause, listeners };
}

async function connected(views: readonly PostView[], phone: Partial<ReturnType<typeof fakeEngine>['phone']> = {}) {
  const engine = fakeEngine(views);
  Object.assign(engine.phone, phone);
  const tasks = launch(fakePhone(), 'alex');
  const leave = connectVideoPosts({ ...engine.io, tasks });
  await Promise.resolve();
  return { ...engine, tasks, leave, only: () => tasks.get(tasks.ids()[0] ?? '') };
}

const CARD: Tier = { is: 'keeps-going', via: 'system-card' };
const OPEN: Tier = { is: 'needs-app-open' };

describe('what they are posting as a task', () => {
  it.each([
    ['uploading', [post('a', UPLOADING, 40)], { is: 'running' }, CARD, 'stop'],
    ['paused by the engine', [post('a', { kind: 'paused' }, 40)], { is: 'running' }, CARD, 'stop'],
    ['almost live', [post('a', { kind: 'almost-live' }, 99)], { is: 'running' }, CARD, 'stop'],
    ['made ready', [post('a', { kind: 'preparing' })], { is: 'running' }, OPEN, 'stop'],
    [
      'asking about mobile data',
      [post('a', { kind: 'mobile-data-question' })],
      { is: 'waiting', reason: 'climber-answer' },
      CARD,
      'stop',
    ],
    ['waiting for Wi-Fi', [post('a', { kind: 'waiting-for-wifi' })], { is: 'waiting', reason: 'wifi' }, CARD, 'stop'],
    ['no signal', [post('a', { kind: 'waiting-for-signal' })], { is: 'waiting', reason: 'signal' }, CARD, 'stop'],
    [
      'failed',
      [post('a', failedFor('timeout'))],
      { is: 'failed', reason: words('sent.reason.timeout'), isRetryable: true },
      CARD,
      'retry,clear,askBeforeClear',
    ],
    [
      'failed for good',
      [post('a', failedFor('too-long', false))],
      { is: 'failed', reason: words('sent.reason.tooLong'), isRetryable: false },
      CARD,
      'clear,askBeforeClear',
    ],
    [
      'the rules',
      [post('a', failedFor('rules'))],
      { is: 'failed', reason: words('sent.reason.rules'), isRetryable: false },
      CARD,
      'clear,askBeforeClear',
    ],
    [
      'never queued',
      [post('a', NOT_QUEUED)],
      { is: 'failed', reason: words('postingNow.again'), isRetryable: false },
      CARD,
      'clear,askBeforeClear',
    ],
    [
      'failed for two reasons',
      [post('a', failedFor('timeout')), post('b', failedFor('too-long', false))],
      { is: 'failed', reason: words('postingNow.failed', 2), isRetryable: true },
      CARD,
      'retry,clear,askBeforeClear',
    ],
  ])('says %s', async (_name, views, state, tier, actions) => {
    const { tasks, only } = await connected(views);
    expect(only()).toMatchObject({
      id: 'video-post:a',
      owner: 'alex',
      state,
      tier,
      canPause: false,
      notifyOnDone: 'never',
    });
    expect(only()?.canStop).toBe(actions === 'stop');
    expect(only()?.confirmStop).toBe(actions === 'stop');
    expect(tasks.actionNames('video-post:a')).toBe(actions);
  });

  it('says who keeps it going, and that a copy waits for the climber', async () => {
    const making = [post('a', { kind: 'preparing' })];
    expect((await connected(making, { cutGoesOn: true })).only()?.tier).toEqual(CARD);
    expect((await connected(making, { cutWaits: true })).only()?.state).toEqual({ is: 'paused', by: 'system' });
    const up = [post('a', UPLOADING, 5)];
    expect((await connected(up, { isIos: false })).only()?.tier).toEqual({ is: 'keeps-going', via: 'system-transfer' });
    expect((await connected(up, { isKeptRunning: false })).only()?.tier).toEqual(OPEN);
  });

  it.each<[PostingPhone['halt'], TaskState]>([
    ['system', { is: 'paused', by: 'system' }],
    ['heat', { is: 'paused', by: 'heat' }],
    ['user', { is: 'paused', by: 'user' }],
    ['network', { is: 'waiting', reason: 'signal' }],
    [null, { is: 'running' }],
  ])('says why it stands still once the app is not kept running: %s', async (halt, state) => {
    const waiting = [post('a', { kind: 'paused' }, 40), post('b', { kind: 'queued' })];
    expect((await connected(waiting, { halt })).only()?.state).toEqual(state);
    // iOS sends what it has on its own.
    expect((await connected([post('a', UPLOADING, 40)], { halt })).only()?.state).toEqual({ is: 'running' });
  });

  it('can be paused where that is real, and goes on from there', async () => {
    const { tasks, only, say, phone, pause, discard } = await connected([post('a', UPLOADING, 40)], { canPause: true });
    expect(only()?.canPause).toBe(true);
    expect(tasks.actionNames('video-post:a')).toBe('stop,pause');
    tasks.actions('video-post:a').pause?.();
    expect(pause.start).toHaveBeenCalledOnce();
    phone.isPaused = true;
    await say([post('a', { kind: 'paused' }, 40)]);
    expect(only()?.state).toEqual({ is: 'paused', by: 'user' });
    expect(tasks.actionNames('video-post:a')).toBe('stop,resume');
    tasks.actions('video-post:a').resume?.();
    expect(pause.lift).toHaveBeenCalledOnce();
    expect(discard).not.toHaveBeenCalled();
  });

  it('is paused only once the copy that was being made is done', async () => {
    const paused = { canPause: true, isPaused: true, isMakingCopy: true };
    const { only, say, phone, tasks } = await connected([post('a', { kind: 'preparing' })], paused);
    expect(only()).toMatchObject({ state: { is: 'running' }, subtitle: words('sent.preparingAway') });
    expect(tasks.actionNames('video-post:a')).toBe('stop,resume');
    phone.isMakingCopy = false;
    await say([post('a', { kind: 'paused' })]);
    expect(only()?.state).toEqual({ is: 'paused', by: 'user' });
  });

  it('keeps going without the card and the app once the phone or the server has all of it', async () => {
    const alone = { isKeptRunning: false, goesOnAlone: true };
    const transfer: Tier = { is: 'keeps-going', via: 'system-transfer' };
    const waits = [post('a', UPLOADING, 5), post('b', { kind: 'waiting-for-wifi' })];
    expect((await connected(waits, alone)).only()?.tier).toEqual(transfer);
    expect((await connected(waits, { ...alone, isKeptRunning: true })).only()?.tier).toEqual(transfer);
    // One that still has to be made ready does need them.
    expect((await connected([...waits, post('c', { kind: 'preparing' })], alone)).only()?.tier).toEqual(OPEN);
  });

  it('says it needs the app again after Stop in the task manager', async () => {
    const { only, phone, say } = await connected([post('a', UPLOADING, 5)], {
      isKeptRunning: false,
      goesOnAlone: true,
    });
    expect(only()?.tier).toEqual({ is: 'keeps-going', via: 'system-transfer' });
    phone.goesOnAlone = false;
    await say([post('a', UPLOADING, 5)]);
    expect(only()?.tier).toEqual(OPEN);
  });

  it('counts videos with a part of the one that goes up, and a part alone for one video', async () => {
    const { only, say } = await connected([post('a', UPLOADING, 0), post('b', { kind: 'queued' })]);
    expect(only()?.progress).toEqual({ type: 'unknown' });
    expect(only()?.title).toEqual(words('postingNow.title', 2));
    await say([post('a', LIVE, 100), post('b', UPLOADING, 40)]);
    expect(only()?.progress).toEqual({ type: 'units', done: 1.4, total: 2, unit: 'videos' });
    expect((await connected([post('a', UPLOADING, 40)])).only()?.progress).toEqual({ type: 'fraction', fraction: 0.4 });
  });

  it('is done after the last one, for as long as the engine has them', async () => {
    const { tasks, only, say } = await connected([post('a', UPLOADING, 40), post('b', { kind: 'queued' })]);
    await say([post('a', LIVE, 100), post('b', UPLOADING, 90)]);
    await say([post('a', LIVE, 100), post('b', LIVE, 100)]);
    expect(only()).toMatchObject({
      id: 'video-post:a',
      state: { is: 'done', result: words('postingNow.toast', 2) },
      progress: { type: 'units', done: 2, total: 2 },
      canStop: false,
      endedAt: NOW,
    });
    expect(tasks.actionNames('video-post:a')).toBe('clear');
    // The next run is a row of its own.
    await say([post('a', LIVE, 100), post('b', LIVE, 100), post('c', UPLOADING, 1)]);
    expect([...tasks.ids()].sort()).toEqual(['video-post:a', 'video-post:c']);
    await say([post('c', UPLOADING, 1)]);
    expect(tasks.ids()).toEqual(['video-post:c']);
  });

  it('is stopped when they took back every video, and keeps the rest of the row', async () => {
    const { tasks, only, say, discard } = await connected([post('a', UPLOADING, 40), post('b', failedFor('timeout'))]);
    expect(only()?.subtitle).toEqual(words('postingNow.failed', 1));
    tasks.actions('video-post:a').stop?.();
    expect(discard.mock.calls).toEqual([['a']]);
    await say([]);
    expect(only()).toMatchObject({ state: { is: 'stopped' }, canStop: false });
    expect(only()?.subtitle).toBeUndefined();
    tasks.actions('video-post:a').clear?.();
    expect(tasks.ids()).toEqual([]);
  });

  it('tries again only what can be, takes away all that failed, and goes once they are gone', async () => {
    const { tasks, say, tryAgain, discard } = await connected([
      post('a', failedFor('timeout')),
      post('b', failedFor('rules')),
      post('c', failedFor('removed', false)),
    ]);
    tasks.actions('video-post:a').retry?.();
    expect(tryAgain.mock.calls).toEqual([['a']]);
    expect(tasks.actions('video-post:a').askBeforeClear?.()).toEqual(words('storage.removeTitle', 2));
    tasks.actions('video-post:a').clear?.();
    expect(discard.mock.calls).toEqual([['a'], ['b']]);
    await say([]);
    expect(tasks.ids()).toEqual([]);
  });

  it('keeps the row when a video goes up again under a new id', async () => {
    const { tasks, only, say } = await connected([post('a', failedFor('timeout'))]);
    await say([post('a2', UPLOADING, 3)]);
    expect(tasks.ids()).toEqual(['video-post:a']);
    expect(only()?.state).toEqual({ is: 'running' });
    expect(only()?.endedAt).toBeUndefined();
  });

  it('changes nothing for a tick that says the same', async () => {
    const { only, say } = await connected([post('a', UPLOADING, 40)]);
    const before = only();
    await say([post('a', UPLOADING, 40)]);
    expect(only()).toBe(before);
  });

  it('ticks only when something moved, so a stuck one looks stuck', async () => {
    const at = (percent: number) => [
      post('a', UPLOADING, percent),
      post('b', { kind: 'queued' }),
      post('c', UPLOADING),
    ];
    const { tasks, say, clock, phone } = await connected(at(40));
    const tick = async (seconds: number, percent: number) => {
      clock.at = NOW + seconds * 1000;
      await say(at(percent));
      return (tasks.tickedAt('video-post:a') ?? 0) - NOW;
    };
    expect(await tick(10, 40)).toBe(0);
    // Too little to change the row, and still a tick. Seeing the same again is none.
    expect(await tick(20, 41)).toBe(20_000);
    expect(await tick(90, 41)).toBe(20_000);
    phone.cutDone = 0.1;
    expect(await tick(100, 41)).toBe(100_000);
    clock.at = NOW + 110_000;
    await say([post('a', { kind: 'waiting-for-wifi' }, 41)]);
    expect(tasks.tickedAt('video-post:a')).toBe(NOW + 110_000);
  });

  it('finds the row it left behind, with Try again, and drops one that the engine is done with', async () => {
    const phone = fakePhone();
    const firstRun = fakeEngine([post('a', failedFor('timeout')), post('b', failedFor('timeout'))]);
    connectVideoPosts({ ...firstRun.io, tasks: launch(phone, 'alex') });
    await Promise.resolve();

    // `a` is gone since, and the row is still about `b`.
    const tasks = launch(phone, 'alex');
    connectVideoPosts({ ...fakeEngine([post('b', failedFor('timeout'))]).io, tasks });
    expect(tasks.actionNames('video-post:a')).toBe('clear');
    await Promise.resolve();
    expect(tasks.ids()).toEqual(['video-post:a']);
    expect(tasks.actionNames('video-post:a')).toBe('retry,clear,askBeforeClear');

    const later = launch(phone, 'alex');
    connectVideoPosts({ ...fakeEngine([]).io, tasks: later });
    await Promise.resolve();
    expect(later.ids()).toEqual([]);
  });

  it('says nothing until the engine and the registry agree on the account', async () => {
    const tasks = launch(fakePhone());
    const engine = fakeEngine([post('a', UPLOADING, 40)], 'alex');
    connectVideoPosts({ ...engine.io, tasks });
    await Promise.resolve();
    expect(tasks.ids()).toEqual([]);
    tasks.setOwner('alex');
    await Promise.resolve();
    expect(tasks.ids()).toEqual(['video-post:a']);
    // The registry hears of the next climber first, while the engine still has the videos of this one.
    tasks.setOwner('sam');
    await Promise.resolve();
    expect(tasks.ids()).toEqual([]);
    await engine.say([post('s', UPLOADING, 1)], 'sam');
    expect(tasks.get('video-post:s')?.owner).toBe('sam');
  });

  it('stops listening, also to what it had planned', async () => {
    const engine = fakeEngine([post('a', UPLOADING, 40)]);
    const tasks = launch(fakePhone(), 'alex');
    connectVideoPosts({ ...engine.io, tasks })();
    await Promise.resolve();
    expect(engine.listeners.size).toBe(0);
    expect(tasks.ids()).toEqual([]);
  });
});
