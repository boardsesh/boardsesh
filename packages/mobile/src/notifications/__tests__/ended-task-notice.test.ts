import type { Notification, NotificationResponse } from 'expo-notifications';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  os: 'ios',
  permission: vi.fn(),
  schedule: vi.fn(),
  dismiss: vi.fn(),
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
  dismissNotificationAsync: mocks.dismiss,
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
import { dismissEndedTaskNotice, maySayNotices, showEndedTaskNotice } from '../ended-task-notice';
import { ENDED_TASK_NOTICE } from '../ended-task-tap';
import { resolveNotificationRoute, setupNotificationHandlers } from '../handlers';

const words = { title: 'Finished your export', body: 'Ready to save', channel: 'Finished work' };
const HOME = { path: '/settings/export', params: { board: 'kilter' } };
const tapped = (payload: Record<string, unknown>, identifier = 'one', date = 1) =>
  ({ date, request: { identifier, content: { data: payload } } }) as unknown as Notification;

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
    await showEndedTaskNotice('long-task:a', [task('a', { home: HOME })], words);
    expect(mocks.channel).toHaveBeenCalledWith('Finished work');
    expect(mocks.schedule).toHaveBeenCalledExactlyOnceWith({
      identifier: 'long-task:a',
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
    mocks.dismiss.mockRejectedValue(new Error('no'));
    await expect(showEndedTaskNotice('long-task:a', [task('a')], words)).resolves.toBeUndefined();
    await expect(dismissEndedTaskNotice('long-task:a')).resolves.toBeUndefined();
    expect(mocks.dismiss).toHaveBeenCalledExactlyOnceWith('long-task:a');
  });

  it.each([
    ['their one screen', HOME, HOME],
    ['the settings, with the row for every task, when they differ', { path: '/boards' }, { path: '/settings' }],
  ])('leads from several tasks to %s', async (_name, other, home) => {
    await showEndedTaskNotice('long-task:a', [task('a', { home: HOME }), task('b', { home: other })], words);
    expect(mocks.schedule.mock.lastCall?.[0].content.data).toEqual({ type: ENDED_TASK_NOTICE, home });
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

  it('counts again for a later message in the same place, and once for each', () => {
    const onEndedTask = vi.fn(() => true);
    setupNotificationHandlers({ push: vi.fn() }, { onEndedTask });
    const [hear] = mocks.listen.mock.calls[0] as [(tap: NotificationResponse) => void];
    for (const date of [1, 1, 2]) {
      hear({ notification: tapped(payload, 'long-task:a', date) } as unknown as NotificationResponse);
    }
    expect(onEndedTask).toHaveBeenCalledTimes(2);
  });

  it('about several tasks opens the home and asks no task', () => {
    const router = { push: vi.fn() };
    const onEndedTask = vi.fn(() => true);
    setupNotificationHandlers(router, { onEndedTask });
    const [hear] = mocks.listen.mock.calls[0] as [(tap: NotificationResponse) => void];
    const several = tapped({ type: ENDED_TASK_NOTICE, home: { path: '/settings' } }, 'long-task:several');
    hear({ notification: several } as unknown as NotificationResponse);
    expect(onEndedTask).not.toHaveBeenCalled();
    expect(router.push).toHaveBeenCalledOnce();
  });
});
