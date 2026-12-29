import type { Notification, NotificationResponse } from 'expo-notifications';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  os: 'ios',
  permission: vi.fn(),
  schedule: vi.fn(),
  ask: vi.fn(),
  channel: vi.fn(),
  listen: vi.fn(),
  last: vi.fn(),
}));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return mocks.os;
    },
  },
}));
vi.mock('react-native-mmkv', () => ({ createMMKV: () => ({}) }));
vi.mock('expo-notifications', () => ({
  getPermissionsAsync: mocks.permission,
  scheduleNotificationAsync: mocks.schedule,
  requestPermissionsAsync: mocks.ask,
  addNotificationResponseReceivedListener: mocks.listen,
  addNotificationReceivedListener: mocks.listen,
  getLastNotificationResponse: mocks.last,
}));
vi.mock('../../../modules/background-work/src/index', () => ({
  DONE_CHANNEL_ID: 'boardsesh_work_done',
  ensureDoneChannel: mocks.channel,
}));

import { task } from '../../lib/long-tasks/__tests__/task-fixture';
import { maySayNotices, showEndedTaskNotice } from '../ended-task-notice';
import { ENDED_TASK_NOTICE } from '../ended-task-tap';
import { resolveNotificationRoute, setupNotificationHandlers } from '../handlers';

const words = { title: 'Finished your export', body: 'Ready to save', channel: 'Finished work' };
const HOME = { path: '/settings/export', params: { board: 'kilter' } };
const tapped = (payload: Record<string, unknown>, identifier = 'one') =>
  ({ request: { identifier, content: { data: payload } } }) as unknown as Notification;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.os = 'ios';
  mocks.listen.mockReturnValue({ remove: () => {} });
});

describe('the message that a task ended', () => {
  it.each([
    ['ios', null],
    ['android', { channelId: 'boardsesh_work_done' }],
  ])('goes out at once, on the done channel (%s)', async (os, trigger) => {
    mocks.os = os;
    await showEndedTaskNotice(task('a', { home: HOME }), words);
    expect(mocks.channel).toHaveBeenCalledWith('Finished work');
    expect(mocks.schedule).toHaveBeenCalledExactlyOnceWith({
      content: {
        title: 'Finished your export',
        body: 'Ready to save',
        data: { type: ENDED_TASK_NOTICE, taskId: 'a', home: HOME },
      },
      trigger,
    });
  });

  it('keeps a phone that refuses to itself', async () => {
    mocks.schedule.mockRejectedValue(new Error('no'));
    await expect(showEndedTaskNotice(task('a'), words)).resolves.toBeUndefined();
  });

  it.each([
    ['granted', true],
    ['denied', false],
    ['undetermined', false],
  ])('reads that notifications are %s and never asks', async (status, expected) => {
    mocks.permission.mockResolvedValue({ status });
    expect(await maySayNotices()).toBe(expected);
    expect(mocks.ask).not.toHaveBeenCalled();
  });
});

describe('a tap on it', () => {
  const payload = { type: ENDED_TASK_NOTICE, taskId: 'a', home: HOME };

  it.each([
    [HOME, HOME],
    [{ path: '/boards' }, { path: '/boards' }],
    [{ path: '/boards', params: { board: 4 } }, { path: '/boards' }],
    [{ path: 'https://example.com' }, null],
    [{ path: '//example.com' }, null],
    [undefined, null],
  ])('opens the home %j', (home, expected) => {
    expect(resolveNotificationRoute(tapped({ ...payload, home }))).toEqual(expected);
  });

  it.each([
    [true, 0],
    [false, 1],
  ])('with the task opening its own screen (%s) pushes %i times', (hasOpened, pushes) => {
    const router = { push: vi.fn() };
    const onEndedTask = vi.fn(() => hasOpened);
    const response = { notification: tapped(payload, `tap-${hasOpened}`) } as unknown as NotificationResponse;
    mocks.last.mockReturnValue(response);
    setupNotificationHandlers(router, { onEndedTask });
    // The listener hears the tap that opened the app too.
    const [hear] = mocks.listen.mock.calls[0] as [(tap: NotificationResponse) => void];
    hear(response);
    expect(onEndedTask).toHaveBeenCalledExactlyOnceWith('a');
    expect(router.push).toHaveBeenCalledTimes(pushes);
    if (!hasOpened) {
      expect(router.push).toHaveBeenCalledWith({ pathname: HOME.path, params: HOME.params });
    }
  });
});
