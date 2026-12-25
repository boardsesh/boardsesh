import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Notification, NotificationResponse } from 'expo-notifications';

const phone = vi.hoisted(() => ({
  tapped: null as NotificationResponse | null,
  hear: (_response: NotificationResponse) => {},
}));
vi.mock('expo-notifications', () => ({
  addNotificationResponseReceivedListener: (listener: typeof phone.hear) => {
    phone.hear = listener;
    return { remove: () => {} };
  },
  addNotificationReceivedListener: () => ({ remove: () => {} }),
  getLastNotificationResponse: () => phone.tapped,
}));

import { videoCommentPushOf } from '../video-comment-push';

const uuid = (digit: number) => `${`${digit}`.repeat(8)}-1111-4111-8111-${`${digit}`.repeat(12)}`;
const COMMENT = {
  type: 'comment_on_climb_video',
  notificationUuid: uuid(1),
  videoId: uuid(2),
  commentUuid: uuid(3),
  parentCommentUuid: null,
};
const REPLY = { ...COMMENT, type: 'comment_reply', commentUuid: uuid(4), parentCommentUuid: uuid(3) };
const push = (data: unknown, identifier = 'push-1') =>
  ({ request: { identifier, content: { data } } }) as unknown as Notification;
const tap = (data: unknown, identifier?: string) =>
  ({ notification: push(data, identifier) }) as unknown as NotificationResponse;

describe('what a push about a comment on a video says', () => {
  it('names the video and the comment', () => {
    expect(videoCommentPushOf(push(COMMENT))).toEqual({
      type: 'comment_on_climb_video',
      videoId: uuid(2),
      notificationUuid: uuid(1),
      commentsAt: { commentUuid: uuid(3), parentCommentUuid: null },
    });
    expect(videoCommentPushOf(push(REPLY))).toMatchObject({
      type: 'comment_reply',
      commentsAt: { commentUuid: uuid(4), parentCommentUuid: uuid(3) },
    });
  });

  it.each([
    ['an older one', undefined],
    ['one that is broken', '../settings'],
  ])('still opens the comments without a comment, for %s', (_what, broken) => {
    const older = { ...COMMENT, notificationUuid: broken, commentUuid: broken, parentCommentUuid: broken };
    expect(videoCommentPushOf(push(older))).toEqual({
      type: 'comment_on_climb_video',
      videoId: uuid(2),
      notificationUuid: null,
      commentsAt: { commentUuid: null, parentCommentUuid: null },
    });
  });

  it.each([
    ['a reply about something else', { ...REPLY, videoId: undefined }],
    ['a video that has no such id', { ...COMMENT, videoId: '../settings' }],
    ['another notice about a video', { ...COMMENT, type: 'climb_video_hidden' }],
    ['nothing at all', undefined],
  ])('is none for %s', (_what, data) => expect(videoCommentPushOf(push(data))).toBeNull());
});

describe('a tap on one', () => {
  const router = { push: vi.fn() };
  const opens = vi.fn();
  /** The module remembers what it opened, so each test has its own. */
  const start = async (canNavigate = true) => {
    const { setupNotificationHandlers } = await import('../handlers');
    return setupNotificationHandlers(router, { canNavigate, onVideoComment: opens });
  };
  beforeEach(() => {
    vi.resetModules();
    phone.tapped = null;
    router.push.mockReset();
    opens.mockReset();
  });

  it('goes to what opens videos, and to no page of its own', async () => {
    await start();
    phone.hear(tap(COMMENT));
    phone.hear(tap(REPLY, 'push-2'));
    expect(opens.mock.calls.map(([{ type }]) => type)).toEqual(['comment_on_climb_video', 'comment_reply']);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('that started the app waits until they are signed in, and opens once', async () => {
    phone.tapped = tap(COMMENT);
    const stop = await start(false);
    expect(opens).not.toHaveBeenCalled();
    stop();
    await start();
    expect(opens).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ videoId: uuid(2) }));
    // Everything it depends on is set up again whenever a flag changes.
    await start();
    phone.hear(tap(COMMENT));
    expect(opens).toHaveBeenCalledOnce();
  });
});
