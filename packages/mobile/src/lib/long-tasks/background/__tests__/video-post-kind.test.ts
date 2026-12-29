import { beforeEach, expect, it, vi } from 'vitest';
import type { PostingNow } from '../../../video-post/posting-now';
import type { PostView } from '../../../video-post/post-views';
import type { PostedNotice } from '../../../video-post/background-card';
import { run, upOn } from '../../../video-post/__tests__/fake-card-phone';
import { task } from '../../__tests__/task-fixture';

const posting = vi.hoisted(() => ({
  now: null as PostingNow | null,
  changed: new Set<() => void>(),
  done: new Set<(up: readonly PostView[]) => void>(),
}));
vi.mock('../../../background-work/shared-work', () => ({ postingWork: {} }));
vi.mock('../../../video-post/video-posts', () => ({ videoPosts: { getState: () => ({ posts: [] }) } }));
vi.mock('../../adapters/video-post', () => ({ postingPhone: () => ({}) }));
vi.mock('../../../video-post/card-run', () => ({
  cardRun: { now: () => posting.now, subscribe: () => () => {}, uploads: () => [], views: () => [] },
}));
vi.mock('../../../video-post/use-posting-now', () => ({
  postingRun: {
    now: () => posting.now,
    subscribe: (listener: () => void) => {
      posting.changed.add(listener);
      return () => posting.changed.delete(listener);
    },
    onDone: (listener: (up: readonly PostView[]) => void) => {
      posting.done.add(listener);
      return () => posting.done.delete(listener);
    },
  },
}));

import { climberAsked } from '../../../video-post/climber-asked';
import { waitsForApp, whileCutting } from '../../../video-post/cutting';
import { postingPause } from '../../../video-post/posting-pause';
import { videoPostKind } from '../video-post-kind';

const notify = vi.fn<(notice: PostedNotice) => void>();
const say = (now: PostingNow | null, up: readonly PostView[] = []) => {
  posting.now = now;
  posting.changed.forEach((listener) => listener());
  if (up.length > 0) {
    posting.done.forEach((listener) => listener(up));
  }
};
beforeEach(() => {
  posting.now = null;
  notify.mockClear();
  postingPause.lift();
});

it('moves while any video does, whatever the row says about the others', () => {
  const kind = videoPostKind(notify);
  const asks = task('a', { state: { is: 'waiting', reason: 'climber-answer' } });
  posting.now = run({ line: 'asks', onTheirWay: 2, waiting: 1 });
  expect(kind.isMoving?.(asks)).toBe(true);
  // A finished row of an earlier run is no part of this one.
  expect(kind.isMoving?.(task('b', { state: { is: 'done' } }))).toBe(false);
  posting.now = run({ line: 'getting', preparing: 1 });
  waitsForApp(true);
  expect(kind.isMoving?.(task('a'))).toBe(false);
  waitsForApp(false);
  expect(kind.isMoving?.(task('a'))).toBe(true);
  postingPause.start();
  expect(kind.isMoving?.(task('a'))).toBe(false);
});

it('keeps the app for the copy that is being made when they pause, and for no other', async () => {
  const kind = videoPostKind(notify);
  const leave = kind.notices?.((message) => void message());
  const heard = vi.fn();
  postingPause.subscribe(heard);
  const t = ((key: string) => key) as never;
  posting.now = run({ line: 'getting', preparing: 2, onTheirWay: 2, total: 2 });
  const first = Promise.withResolvers<void>();
  const cut = whileCutting(() => first.promise);
  expect(kind.line?.(t)).toBeNull();
  postingPause.start();
  expect([kind.isMoving?.(task('a')), kind.line?.(t)]).toEqual([true, 'sent.preparingAway']);
  heard.mockClear();
  first.resolve();
  await cut;
  expect(heard).toHaveBeenCalledOnce();
  expect(kind.isMoving?.(task('a'))).toBe(false);
  void whileCutting(() => new Promise(() => {}));
  expect(kind.isMoving?.(task('a'))).toBe(false);
  // Their own pause: nothing failed, so the phone says nothing.
  say(posting.now);
  expect(notify).not.toHaveBeenCalled();
  leave?.();
});

it('goes on after a pause once the climber is back, or does something with a post', () => {
  const kind = videoPostKind(notify);
  const asked = vi.fn();
  const leave = kind.asked?.(asked);
  postingPause.start();
  climberAsked();
  expect([postingPause.isOn(), asked.mock.calls.length]).toEqual([false, 1]);
  leave?.();
  postingPause.start();
  kind.onReturn?.();
  expect(postingPause.isOn()).toBe(false);
});

it('ends well when nothing failed since it asked', () => {
  const kind = videoPostKind(notify);
  posting.now = run({ failed: 1 });
  kind.onBegin?.();
  posting.now = run({ onTheirWay: 0, failed: 1 });
  expect(kind.hasSucceeded?.()).toBe(true);
  posting.now = run({ onTheirWay: 0, failed: 2 });
  expect(kind.hasSucceeded?.()).toBe(false);
});

it('says once per run what went up, or that one did not', () => {
  const leave = videoPostKind(notify).notices?.((message) => void message());
  say(run());
  say(null, [upOn('Floats Your Boat')]);
  expect(notify.mock.calls).toEqual([[expect.objectContaining({ kind: 'live', climbName: 'Floats Your Boat' })]]);
  say(run({ onTheirWay: 2, total: 2 }));
  say(run({ onTheirWay: 0, failed: 1 }), [upOn('Other')]);
  expect(notify.mock.lastCall).toEqual([{ kind: 'failed' }]);
  expect(notify).toHaveBeenCalledTimes(2);
  leave?.();
  expect([posting.changed.size, posting.done.size]).toEqual([0, 0]);
});
