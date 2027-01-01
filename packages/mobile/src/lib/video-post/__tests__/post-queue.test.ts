import { describe, expect, it } from 'vitest';
import { defaultEdit } from '@boardsesh/video-edit';
import {
  goesOnAlone,
  holdOn,
  leftToSend,
  mustStop,
  nextUp,
  stepPosts,
  takeBackAll,
  wakePosts,
  type PostEvent,
} from '../post-queue';
import type { PhoneState, VideoPost } from '../video-post';
import { CLIMB, MB } from './fake-phone';

const post = (change: Partial<VideoPost> = {}): VideoPost => ({
  version: 1,
  id: 'a',
  owner: 'alex',
  climb: CLIMB,
  boardUuid: null,
  wallSizeId: null,
  logUuid: null,
  isBoundToLog: false,
  edit: defaultEdit(20_000),
  clipMs: 20_000,
  file: 'a.mp4',
  bytes: 80 * MB,
  isCut: false,
  stage: { kind: 'uploading' },
  percent: 40,
  landed: 32 * MB,
  asked: true,
  handedOver: false,
  isSentNatively: false,
  startedOver: false,
  earlierIds: [],
  mobileData: 'unasked',
  ...change,
});
const phone = (change: Partial<PhoneState> = {}): PhoneState => ({
  online: true,
  metered: false,
  front: true,
  keptRunning: false,
  ...change,
});

describe('stepPosts', () => {
  it.each<[string, Partial<VideoPost>, PostEvent]>([
    ['a lower percentage', {}, { type: 'progress', id: 'a', percent: 39.9, landed: 32 * MB }],
    ['the same percentage', {}, { type: 'progress', id: 'a', percent: 40.9, landed: 32 * MB }],
    [
      'progress once every part is there',
      { stage: { kind: 'processing' } },
      { type: 'progress', id: 'a', percent: 60, landed: 48 * MB },
    ],
    ['a failure after it went live', { stage: { kind: 'live' } }, { type: 'failed', id: 'a', reason: 'internal' }],
    [
      'a second failure',
      { stage: { kind: 'failed', reason: 'limit' } },
      { type: 'failed', id: 'a', reason: 'internal' },
    ],
    ['good news about one taken back', { stage: { kind: 'stopping' } }, { type: 'live', id: 'a' }],
    ['a second look at one taken back', { stage: { kind: 'stopping' } }, { type: 'discarded', id: 'a' }],
    [
      'trying again what can never work',
      { stage: { kind: 'failed', reason: 'too-long' } },
      { type: 'try-again', id: 'a', newId: 'b' },
    ],
    [
      'starting over a second time by itself',
      { stage: { kind: 'processing' }, startedOver: true },
      { type: 'start-over', id: 'a', newId: 'b' },
    ],
    ['trying again what has not failed', {}, { type: 'try-again', id: 'a', newId: 'b' }],
    ['news about an unknown video', {}, { type: 'live', id: 'z' }],
  ])('ignores %s', (_, change, event) => {
    const posts = [post(change)];
    expect(stepPosts(posts, event)).toBe(posts);
  });

  it('never says 100 percent before it is live', () => {
    expect(stepPosts([post()], { type: 'progress', id: 'a', percent: 100, landed: 0 })[0].percent).toBe(99);
  });
});

it('keeps an unconfirmed upload intact without retrying it on restart or granting consent', () => {
  const pending = post({ boardUuid: 'board', logUuid: 'log', isBoundToLog: true });
  const failed = stepPosts([pending], { type: 'failed', id: pending.id, reason: 'public-confirmation' });
  const awake = wakePosts(failed, () => true);
  expect(awake).toEqual([{ ...pending, stage: { kind: 'failed', reason: 'public-confirmation' } }]);
  expect(awake[0]).not.toHaveProperty('confirmPublicBeta');
  expect(nextUp(awake, phone(), true)).toBeNull();
  expect(stepPosts(awake, { type: 'try-again', id: pending.id, newId: 'b' })).toBe(awake);
});

describe('what holds a video back', () => {
  it('counts only what is left to send over mobile data', () => {
    expect(holdOn(post(), phone({ metered: true }), true)).toBeNull();
    // Bytes in the air are lost when the network changes, so the percentage is not what counts.
    expect(holdOn(post({ percent: 90, landed: 24 * MB }), phone({ metered: true }), true)).toBe('mobile-data-question');
    // The server is asked first how much iOS sent in the meantime.
    expect(holdOn(post({ percent: 0, landed: null }), phone({ metered: true }), true)).toBeNull();
  });

  it('leaves the system to it, except over mobile data nobody agreed to', () => {
    const waits = post({ mobileData: 'wait' });
    expect(goesOnAlone(post(), true)).toBe(true);
    expect(goesOnAlone(waits, true)).toBe(false);
    expect(mustStop(post(), phone({ online: false }), true)).toBe(false);
    expect(mustStop(post(), phone({ online: false }), false)).toBe(true);
    expect(mustStop(waits, phone({ front: false }), true)).toBe(true);
  });

  it('keeps the order while the first waits for a signal or is still being copied', () => {
    const first = post({ stage: { kind: 'copying' } });
    const second = post({ id: 'b' });
    expect(nextUp([first, second], phone(), true)).toBeNull();
    expect(nextUp([post({ stage: { kind: 'processing' } }), second], phone(), true)).toBe(second);
    expect(nextUp([post(), second], phone({ online: false }), true)).toBeNull();
  });
});

describe('a sign-out', () => {
  it('leaves what the server still has to delete, and lets one it has whole go live', () => {
    const posts = [
      post({ id: 'halfway' }),
      post({ id: 'never-asked', asked: false }),
      post({ id: 'already-owed', stage: { kind: 'stopping' } }),
      post({ id: 'all-there', stage: { kind: 'processing' } }),
      post({ id: 'live', stage: { kind: 'live' } }),
      post({ id: 'failed', stage: { kind: 'failed', reason: 'limit' } }),
    ];
    const left = takeBackAll(posts);
    expect(left.map(({ id }) => id)).toEqual(['halfway', 'already-owed', 'failed']);
    expect(left.every(({ stage }) => stage.kind === 'stopping')).toBe(true);
  });

  it('counts the videos it stops', () => {
    const posts = [
      post({ stage: { kind: 'copying' } }),
      post(),
      post({ stage: { kind: 'failed', reason: 'kept-dropping' } }),
      post({ stage: { kind: 'failed', reason: 'too-long' } }),
      post({ stage: { kind: 'processing' } }),
      post({ stage: { kind: 'live' } }),
      post({ stage: { kind: 'stopping' } }),
    ];
    expect(leftToSend(posts)).toHaveLength(3);
  });
});
