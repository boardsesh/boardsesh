import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Notification } from 'expo-notifications';

const mocks = vi.hoisted(() => ({
  permission: vi.fn(),
  schedule: vi.fn(),
  ask: vi.fn(),
}));
vi.mock('expo-notifications', () => ({
  getPermissionsAsync: mocks.permission,
  scheduleNotificationAsync: mocks.schedule,
  requestPermissionsAsync: mocks.ask,
}));

import { takeNoticed } from '../../lib/video-post/noticed-posts';
import { resolveNotificationRoute } from '../handlers';
import { POSTED_VIDEO_NOTICE, showPostedNotice } from '../posted-video-notice';

const words = () => 'Your video is on Floats Your Boat';

beforeEach(() => {
  vi.resetAllMocks();
});

describe('the message that a video is up', () => {
  it('is shown at once when notifications are on', async () => {
    mocks.permission.mockResolvedValue({ status: 'granted' });
    await showPostedNotice({ kind: 'live', climbName: 'Floats Your Boat', count: 1, ids: ['a'] }, words);
    expect(mocks.schedule).toHaveBeenCalledWith({
      content: { title: 'Your video is on Floats Your Boat', data: { type: POSTED_VIDEO_NOTICE } },
      trigger: null,
    });
    // The toast leaves it out once they are back.
    expect(takeNoticed(['a'])).toBe(true);
  });

  it('leaves the toast alone when it could not say it', async () => {
    mocks.permission.mockResolvedValue({ status: 'denied' });
    await showPostedNotice({ kind: 'live', climbName: null, count: 2, ids: ['b', 'c'] }, words);
    expect(takeNoticed(['b', 'c'])).toBe(false);
  });

  it.each(['denied', 'undetermined'])('never asks, and says nothing, when they are %s', async (status) => {
    mocks.permission.mockResolvedValue({ status });
    await showPostedNotice({ kind: 'failed' }, words);
    expect(mocks.schedule).not.toHaveBeenCalled();
    expect(mocks.ask).not.toHaveBeenCalled();
  });

  it('keeps a phone that refuses to itself', async () => {
    mocks.permission.mockRejectedValue(new Error('no'));
    await expect(showPostedNotice({ kind: 'failed' }, words)).resolves.toBeUndefined();
  });

  it('opens Your videos on a tap', () => {
    const tapped = { request: { identifier: 'one', content: { data: { type: POSTED_VIDEO_NOTICE } } } };
    expect(resolveNotificationRoute(tapped as unknown as Notification)).toEqual({ path: '/my-attempts' });
  });
});
