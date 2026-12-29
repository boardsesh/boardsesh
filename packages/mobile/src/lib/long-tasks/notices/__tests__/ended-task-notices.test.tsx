// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({
  isOn: true,
  currentState: 'background',
  show: vi.fn(),
  dismiss: vi.fn(),
  may: vi.fn(),
}));
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({ getString: () => undefined, set: vi.fn(), remove: vi.fn(), getAllKeys: () => [] }),
}));
vi.mock('react-native', () => ({
  AppState: {
    get currentState() {
      return phone.currentState;
    },
    addEventListener: () => ({ remove: () => {} }),
  },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: { count?: number }) => (params?.count === undefined ? key : `${key} ${params.count}`),
  }),
}));
vi.mock('../../long-tasks-flag', () => ({ isLongTasksOn: () => phone.isOn }));
vi.mock('../../../../notifications/ended-task-notice', () => ({
  maySayNotices: phone.may,
  showEndedTaskNotice: phone.show,
  dismissEndedTaskNotice: phone.dismiss,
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
  await settle(() => {});
  await settle(() => END.forEach((step) => step()));
  expect(phone.show).toHaveBeenCalledExactlyOnceWith('long-task:data-export:a', [longTasks.get('data-export:a')], {
    title: 'mobile.longTasks.notice.done.export 1',
    body: 'settings:export.ready',
    channel: 'mobile.longTasks.notice.channel',
  });
});

it('says what did not finish, and why', async () => {
  render(<EndedTaskNotices />);
  await settle(() => {});
  await settle(() => {
    longTasks.upsert(task('logbook-import:kilter', { kind: 'logbook-import', notifyOnDone: 'failure-only' }));
    longTasks.upsert(failed('logbook-import:kilter', { kind: 'logbook-import', notifyOnDone: 'failure-only' }));
  });
  expect(phone.show.mock.lastCall?.[2]).toMatchObject({
    title: 'mobile.longTasks.notice.failed.import 1',
    body: 'common:longTasks.noSignal',
  });
});

it('makes one message of several downloads that end together, and names them', async () => {
  render(<EndedTaskNotices />);
  await settle(() => {});
  const wall = (name: string, changes = {}) =>
    task(name, { kind: 'board-download', title: { namespace: 'boards', key: name }, ...changes });
  await settle(() => {
    for (const name of ['kilter', 'tension', 'moonboard']) {
      longTasks.upsert(wall(name));
      longTasks.upsert(wall(name, { state: { is: 'done' }, startedAt: NOW - 60_000, endedAt: NOW }));
    }
  });
  expect(new Set(phone.show.mock.calls.map(([identifier]) => identifier))).toEqual(new Set(['long-task:kilter']));
  expect(phone.show.mock.calls[0]?.[2]).toMatchObject({ body: 'boards:kilter' });
  expect(phone.show.mock.lastCall?.[2]).toMatchObject({
    title: 'mobile.longTasks.notice.done.download 3',
    body: 'boards:kilter · boards:tension · boards:moonboard',
  });
});

it('leaves an import alone, which has a message of its own', async () => {
  render(<EndedTaskNotices />);
  await settle(() => {});
  const run = { kind: 'video-import', notifyOnDone: 'when-away' } as const;
  await settle(() => {
    longTasks.upsert(task('video-import:one', run));
    longTasks.upsert(
      task('video-import:one', { ...run, state: { is: 'done' }, startedAt: NOW - 60_000, endedAt: NOW }),
    );
    longTasks.upsert(task('video-import:two', run));
    longTasks.upsert(failed('video-import:two', run));
  });
  expect(phone.show).not.toHaveBeenCalled();
});

it('takes a failure back once its row is gone', async () => {
  render(<EndedTaskNotices />);
  await settle(() => {});
  await settle(() => {
    longTasks.upsert(task('a'));
    longTasks.upsert(failed('a'));
    longTasks.remove('a');
  });
  expect(phone.dismiss).toHaveBeenCalledExactlyOnceWith('long-task:a');
});

it.each([
  ['the flag off', { isOn: false }],
  ['the app in front', { currentState: 'active' }],
])('says nothing with %s', async (_name, state) => {
  Object.assign(phone, state);
  render(<EndedTaskNotices />);
  await settle(() => {});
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
