import { describe, expect, it } from 'vitest';
import { defaultEdit } from '@boardsesh/video-edit';
import { goesOnAlone, holdOn, mustStop, nextUp, stepPosts, type PostEvent } from '../post-queue';
import type { PhoneState, VideoPost } from '../video-post';
import { CLIMB, MB } from './fake-phone';

const post = (change: Partial<VideoPost> = {}): VideoPost => ({
  version: 1,
  id: 'a',
  owner: 'alex',
  climb: CLIMB,
  edit: defaultEdit(20_000),
  clipMs: 20_000,
  file: 'a.mp4',
  bytes: 80 * MB,
  stage: { kind: 'uploading' },
  percent: 40,
  asked: true,
  handedOver: false,
  mobileData: 'unasked',
  ...change,
});
const phone = (change: Partial<PhoneState> = {}): PhoneState => ({
  online: true,
  metered: false,
  front: true,
  ...change,
});

describe('stepPosts', () => {
  it.each<[string, Partial<VideoPost>, PostEvent]>([
    ['a lower percentage', {}, { type: 'progress', id: 'a', percent: 39.9 }],
    ['the same percentage', {}, { type: 'progress', id: 'a', percent: 40.9 }],
    [
      'progress once every part is there',
      { stage: { kind: 'processing' } },
      { type: 'progress', id: 'a', percent: 60 },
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
    ['trying again what has not failed', {}, { type: 'try-again', id: 'a', newId: 'b' }],
    ['news about an unknown video', {}, { type: 'live', id: 'z' }],
  ])('ignores %s', (_, change, event) => {
    const posts = [post(change)];
    expect(stepPosts(posts, event)).toBe(posts);
  });

  it('never says 100 percent before it is live', () => {
    expect(stepPosts([post()], { type: 'progress', id: 'a', percent: 100 })[0].percent).toBe(99);
  });
});

describe('what holds a video back', () => {
  it('counts only what is left to send over mobile data', () => {
    expect(holdOn(post(), phone({ metered: true }), true)).toBeNull();
    expect(holdOn(post({ percent: 30 }), phone({ metered: true }), true)).toBe('mobile-data-question');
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
