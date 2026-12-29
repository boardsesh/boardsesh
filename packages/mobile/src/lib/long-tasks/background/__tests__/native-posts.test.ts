// The card and the native uploader together: one keeper for each video. The queue, the runs, the row and the policy are
// the app's own; the phone, the server and the native side are by hand.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FakeApp } from '../../../video-post/__tests__/fake-phone';
import type { PostedNotice } from '../../../video-post/background-card';
import type { PostView } from '../../../video-post/post-views';

const holder = vi.hoisted(() => ({
  app: null as unknown,
  preparing: [] as unknown[],
  changed: new Set<() => void>(),
  os: 'android',
}));
vi.mock('react-native', () => ({
  AppState: { currentState: 'active' },
  Platform: {
    get OS() {
      return holder.os;
    },
  },
}));
vi.mock('../../../background-work/shared-work', () => ({
  postingWork: { isOnCard: () => true, isBeginning: () => false },
}));
vi.mock('../../../video-post/cut-goes-on', () => ({ cutGoesOnAway: () => true }));
vi.mock('../../long-tasks-flag', () => ({ isLongTasksOn: () => true }));
vi.mock('../../../video-post/use-video-posts', () => ({ videoPostActions: {} }));
vi.mock('../../../video-post/video-posts', () => {
  const app = () => holder.app as FakeApp;
  return {
    videoPosts: {
      getState: () => app().engine.getState(),
      subscribe(listener: () => void) {
        const leave = app().engine.subscribe(listener);
        holder.changed.add(listener);
        return () => {
          leave();
          holder.changed.delete(listener);
        };
      },
    },
    postViews: { all: () => [...app().views.all(), ...(holder.preparing as PostView[])] },
  };
});

import { fakeServer, MB, settle, signedIn, wait } from '../../../video-post/__tests__/fake-phone';
import { fakeUploader } from '../../../video-post/__tests__/fake-uploader';
import { climberAsked } from '../../../video-post/climber-asked';
import { postingPause } from '../../../video-post/posting-pause';
import { postingRun } from '../../../video-post/use-posting-now';
import { videoPosts, postViews } from '../../../video-post/video-posts';
import { connectVideoPosts, postingPhone } from '../../adapters/video-post';
import { watchEndedTasks } from '../../notices/watch-ended-tasks';
import { videoPostKind } from '../video-post-kind';
import { fakeApp } from './fake-app';

const stops: (() => void)[] = [];
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  postingPause.lift();
  holder.preparing = [];
  vi.useRealTimers();
});

async function open() {
  const server = fakeServer();
  const uploader = fakeUploader(server);
  const app = signedIn({ server, uploader });
  holder.app = app;
  const said: PostedNotice[] = [];
  const { work: _work, ...posts } = videoPostKind((notice) => void said.push(notice));
  const system = await fakeApp({ posts });
  const disconnect = connectVideoPosts({
    tasks: system.tasks,
    owner: () => 'alex',
    views: postViews.all,
    run: postingRun,
    phone: postingPhone,
    subscribe: [videoPosts.subscribe, postingPause.subscribe],
    actions: { tryAgain: vi.fn(), discard: vi.fn() },
    pause: postingPause,
    now: Date.now,
  });
  // The message for every other kind. It must never say what the posts say themselves.
  const alsoSaid: string[] = [];
  let isAway = false;
  const stopWatching = watchEndedTasks({
    tasks: system.tasks,
    isAway: () => isAway,
    hasPermission: () => true,
    hasOwnNotice: system.cardKinds.has,
    say: ({ kind }) => void alsoSaid.push(kind),
    takeBack: () => {},
  });
  const go = async (state: 'active' | 'background') => {
    isAway = state === 'background';
    await system.go(state);
  };
  stops.push(stopWatching, disconnect, system.stop);
  await settle();
  return {
    app,
    uploader,
    system,
    said,
    alsoSaid,
    go,
    row: () => system.tasks.get(system.tasks.ids()[0] ?? ''),
    ends: () => system.native.end.mock.calls,
    /** What the system was last asked or told. */
    title: () => system.card()?.title ?? system.native.begin.mock.lastCall?.[0].title,
    async post(isNative: boolean) {
      uploader.phone.isOn = isNative;
      const id = await app.engine.post(app.pick(30 * MB));
      climberAsked();
      await settle();
      return id;
    },
    async prepare(...ids: string[]) {
      holder.preparing = ids.map((id) => ({ id, status: { kind: 'preparing' }, percent: 0, climb: { name: 'Slab' } }));
      holder.changed.forEach((listener) => listener());
      climberAsked();
      await settle();
    },
    async goLive(id: string) {
      server.finish(id, { state: 'READY', failure: null });
      await wait(60_000);
    },
  };
}

describe('a video that the native side sends', () => {
  it('has no card once it is handed over, and one message when it is up', async () => {
    const phone = await open();
    const id = await phone.post(true);
    expect(phone.uploader.handovers).toHaveLength(1);
    expect(phone.ends().length).toBe(phone.system.begins());
    const asked = phone.system.begins();
    phone.uploader.send(id, 2);
    await phone.go('background');
    await phone.go('active');
    await phone.go('background');
    expect(phone.system.begins()).toBe(asked);
    expect(phone.row()).toMatchObject({ state: { is: 'running' }, tier: { is: 'keeps-going' }, canPause: false });
    phone.uploader.send(id);
    await settle();
    expect(phone.said).toEqual([]);
    await phone.goLive(id);
    expect(phone.said).toEqual([expect.objectContaining({ kind: 'live', count: 1, ids: [id] })]);
    // No longer on the card, so only the row itself keeps the general message away.
    expect([phone.system.cardKinds.has('video-post'), phone.row()?.state.is]).toEqual([false, 'done']);
    expect(phone.alsoSaid).toEqual([]);
    expect(phone.system.begins()).toBe(asked);
  });

  it('keeps the card while it is made ready, which then ends well and without a word', async () => {
    const phone = await open();
    await phone.prepare('new');
    expect([phone.system.begins(), phone.ends()]).toEqual([1, []]);
    await phone.go('background');
    holder.preparing = [];
    const id = await phone.post(true);
    expect(phone.uploader.handovers).toHaveLength(1);
    expect([phone.system.begins(), phone.ends()]).toEqual([1, [[true]]]);
    expect(phone.said).toEqual([]);
    phone.uploader.send(id);
    await phone.goLive(id);
    expect(phone.said).toHaveLength(1);
  });

  it('has the card back when it needs the app again', async () => {
    const phone = await open();
    const id = await phone.post(true);
    const asked = phone.system.begins();
    phone.uploader.phone.goesOnAlone = false;
    phone.uploader.change(id, {});
    climberAsked();
    await settle();
    expect(phone.system.begins()).toBe(asked + 1);
    expect(phone.ends()).toHaveLength(asked);
  });

  it('says once that it did not go up, with no card left', async () => {
    const phone = await open();
    const id = await phone.post(true);
    await phone.go('background');
    phone.uploader.change(id, { trouble: 'phone-full' });
    await settle();
    expect(phone.row()?.state.is).toBe('failed');
    expect([phone.said, phone.alsoSaid]).toEqual([[{ kind: 'failed' }], []]);
  });

  it('says on its row that it waits for Wi-Fi, and holds no card for it', async () => {
    const phone = await open();
    const id = await phone.post(true);
    const asked = phone.system.begins();
    phone.uploader.change(id, { waitsFor: 'wifi' });
    await phone.go('background');
    await phone.go('active');
    expect(phone.row()?.state).toEqual({ is: 'waiting', reason: 'wifi' });
    expect(phone.system.begins()).toBe(asked);
  });

  it('is not held by a pause, and the row does not say so', async () => {
    const phone = await open();
    await phone.post(true);
    postingPause.start();
    await settle();
    expect(phone.row()?.state).toEqual({ is: 'running' });
  });
});

it('leaves the native one out of the card for the one that the app sends', async () => {
  const phone = await open();
  const native = await phone.post(true);
  const ours = await phone.post(false);
  await settle();
  expect(phone.row()?.title.params).toEqual({ count: 2 });
  expect(phone.title()).toContain('1');
  expect(phone.title()).not.toContain('2');
  const before = phone.system.card();
  phone.uploader.change(native, { inTheAir: 7 * MB });
  await settle();
  expect(phone.system.card()).toEqual(before);
  expect(before?.transfer?.total).toBe(30 * MB);
  // The native one is up first. The card still counts one.
  phone.uploader.send(native);
  await phone.go('background');
  phone.app.server.finish(native, { state: 'READY', failure: null });
  await wait(1_000);
  expect(phone.title()).not.toContain('2');
  await wait(60_000);
  expect(phone.said).toEqual([]);
  await phone.goLive(ours);
  expect(phone.ends().at(-1)).toEqual([true]);
  expect(phone.said).toEqual([expect.objectContaining({ kind: 'live', count: 2 })]);
  expect(phone.alsoSaid).toEqual([]);
});

it('keeps the one card to the end with the flag off', async () => {
  const phone = await open();
  const first = await phone.post(false);
  const second = await phone.post(false);
  await settle();
  expect(phone.title()).toContain('2');
  await phone.go('background');
  await wait(30_000);
  await phone.goLive(first);
  expect([phone.system.begins(), phone.ends()]).toEqual([1, []]);
  await phone.goLive(second);
  expect([phone.system.begins(), phone.ends()]).toEqual([1, [[true]]]);
  expect(phone.said).toEqual([expect.objectContaining({ kind: 'live', count: 2 })]);
  expect(phone.alsoSaid).toEqual([]);
});
