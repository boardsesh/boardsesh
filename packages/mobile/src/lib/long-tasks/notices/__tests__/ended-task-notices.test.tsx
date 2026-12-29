// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({ isOn: true, currentState: 'background', show: vi.fn(), may: vi.fn() }));
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({ getString: () => undefined, set: vi.fn(), remove: vi.fn(), getAllKeys: () => [] }),
}));
vi.mock('react-native', () => ({
  AppState: {
    get currentState() {
      return phone.currentState;
    },
  },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../long-tasks-flag', () => ({ isLongTasksOn: () => phone.isOn }));
vi.mock('../../../../notifications/ended-task-notice', () => ({
  maySayNotices: phone.may,
  showEndedTaskNotice: phone.show,
}));

import { failed, NOW, task } from '../../__tests__/task-fixture';
import { longTasks } from '../../registry';
import { EndedTaskNotices } from '../EndedTaskNotices';
import { openEndedTask } from '../open-ended-task';

const settle = (change: () => void) => act(async () => change());

beforeEach(() => {
  vi.clearAllMocks();
  phone.may.mockResolvedValue(true);
  Object.assign(phone, { isOn: true, currentState: 'background' });
  longTasks.setOwner('alex');
});
afterEach(async () => {
  cleanup();
  await settle(() => longTasks.forgetAccounts());
});

const END = [
  () => longTasks.upsert(task('data-export:a', { kind: 'data-export' })),
  () =>
    longTasks.upsert(
      task('data-export:a', {
        kind: 'data-export',
        state: { is: 'done', result: { namespace: 'settings', key: 'export.ready' } },
        startedAt: NOW - 60_000,
        endedAt: NOW,
      }),
    ),
];

it('says what is finished, with the words of its row', async () => {
  render(<EndedTaskNotices />);
  await settle(() => END.forEach((step) => step()));
  expect(phone.show).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'data-export:a' }), {
    title: 'mobile.longTasks.notice.done.export',
    body: 'settings:export.ready',
    channel: 'mobile.longTasks.notice.channel',
  });
});

it('says what did not finish, and why', async () => {
  render(<EndedTaskNotices />);
  await settle(() => {
    longTasks.upsert(task('logbook-import:kilter', { kind: 'logbook-import', notifyOnDone: 'failure-only' }));
    longTasks.upsert(failed('logbook-import:kilter', { kind: 'logbook-import', notifyOnDone: 'failure-only' }));
  });
  expect(phone.show.mock.lastCall?.[1]).toMatchObject({
    title: 'mobile.longTasks.notice.failed.import',
    body: 'common:longTasks.noSignal',
  });
});

it.each([
  ['the flag off', { isOn: false }],
  ['the app in front', { currentState: 'active' }],
])('says nothing with %s', async (_name, state) => {
  Object.assign(phone, state);
  render(<EndedTaskNotices />);
  await settle(() => END.forEach((step) => step()));
  expect(phone.show).not.toHaveBeenCalled();
});

it("runs a task's own open, and says when it has none", () => {
  const open = vi.fn();
  longTasks.upsert(task('a'), { open });
  longTasks.upsert(task('b'));
  expect([openEndedTask('a'), openEndedTask('b'), openEndedTask('gone')]).toEqual([true, false, false]);
  expect(open).toHaveBeenCalledOnce();
});
