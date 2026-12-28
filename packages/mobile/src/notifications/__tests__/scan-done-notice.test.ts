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

import { resolveNotificationRoute } from '../handlers';
import { SCAN_DONE_NOTICE, showScanDoneNotice } from '../scan-done-notice';

beforeEach(() => {
  vi.resetAllMocks();
});

describe('the message that the videos are checked', () => {
  it('is shown at once when notifications are on, with counts only', async () => {
    mocks.permission.mockResolvedValue({ status: 'granted' });
    await showScanDoneNotice({ title: '12 videos are checked', body: 'Check 2 that look like sends' });
    expect(mocks.schedule).toHaveBeenCalledWith({
      content: {
        title: '12 videos are checked',
        body: 'Check 2 that look like sends',
        data: { type: SCAN_DONE_NOTICE },
      },
      trigger: null,
    });
  });

  it.each(['denied', 'undetermined'])('never asks, and says nothing, when they are %s', async (status) => {
    mocks.permission.mockResolvedValue({ status });
    await showScanDoneNotice({ title: '1 video is checked' });
    expect(mocks.schedule).not.toHaveBeenCalled();
    expect(mocks.ask).not.toHaveBeenCalled();
  });

  it('keeps a phone that refuses to itself', async () => {
    mocks.permission.mockRejectedValue(new Error('no'));
    await expect(showScanDoneNotice({ title: '1 video is checked' })).resolves.toBeUndefined();
  });

  it('opens the app where it was on a tap, so the review stays on top', () => {
    const tapped = { request: { identifier: 'one', content: { data: { type: SCAN_DONE_NOTICE } } } };
    expect(resolveNotificationRoute(tapped as unknown as Notification)).toBeNull();
  });
});
