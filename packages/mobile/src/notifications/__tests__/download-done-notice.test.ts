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
import { DOWNLOAD_DONE_NOTICE, showDownloadDoneNotice } from '../download-done-notice';

beforeEach(() => {
  vi.resetAllMocks();
});

describe('the message that a board is on the phone', () => {
  it('is shown at once when notifications are on', async () => {
    mocks.permission.mockResolvedValue({ status: 'granted' });
    await showDownloadDoneNotice({ title: 'Downloaded your board', body: 'Garage is available offline' });
    expect(mocks.schedule).toHaveBeenCalledWith({
      content: {
        title: 'Downloaded your board',
        body: 'Garage is available offline',
        data: { type: DOWNLOAD_DONE_NOTICE },
      },
      trigger: null,
    });
  });

  it.each(['denied', 'undetermined'])('never asks, and says nothing, when they are %s', async (status) => {
    mocks.permission.mockResolvedValue({ status });
    await showDownloadDoneNotice({ title: 'Downloaded your board' });
    expect(mocks.schedule).not.toHaveBeenCalled();
    expect(mocks.ask).not.toHaveBeenCalled();
  });

  it('keeps a phone that refuses to itself', async () => {
    mocks.permission.mockRejectedValue(new Error('no'));
    await expect(showDownloadDoneNotice({ title: 'Downloaded your board' })).resolves.toBeUndefined();
  });

  it('opens My boards on a tap', () => {
    const tapped = { request: { identifier: 'one', content: { data: { type: DOWNLOAD_DONE_NOTICE } } } };
    expect(resolveNotificationRoute(tapped as unknown as Notification)).toEqual({ path: '/boards/manage' });
  });
});
