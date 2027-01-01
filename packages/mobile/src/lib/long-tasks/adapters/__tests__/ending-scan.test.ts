import type { TaskState } from '@boardsesh/long-tasks';
import { describe, expect, it, vi } from 'vitest';
import type { EndingScanRun, ScanRunStatus } from '../../../attempts/ending-scan-engine';
import { fakePhone, launch, NOW } from '../../__tests__/task-fixture';

vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('../../../attempts/ending-scan-engine', () => ({ endingScan: {} }));
vi.mock('../../../background-work/shared-work', () => ({ scanWork: {} }));
vi.mock('../../../../components/attempts/open-review', () => ({ showReview: vi.fn() }));

import { connectEndingScan, endingScanRecord } from '../ending-scan';

const run = (patch: Partial<EndingScanRun> = {}): EndingScanRun => ({
  id: '1',
  owner: 'alex',
  asker: 'review',
  status: 'running',
  checked: 3,
  total: 12,
  likely: 0,
  startedAt: NOW - 9000,
  resumedAt: NOW - 5000,
  updatedAt: NOW,
  ...patch,
});

/** The system's card, and the way to the review. */
function card(isHeld: boolean) {
  const listeners = new Set<() => void>();
  let isKept = isHeld;
  return {
    isKeptRunning: () => isKept,
    onCardChange: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    open: vi.fn(),
    lose: () => {
      isKept = false;
      listeners.forEach((listener) => listener());
    },
  };
}

function fakeScan(first: EndingScanRun | null) {
  const listeners = new Set<() => void>();
  let state = { run: first };
  const scan = {
    state: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start: vi.fn(async () => {}),
    stop: vi.fn(),
    setAside: vi.fn(),
    clearRun: vi.fn(),
  };
  const say = (next: EndingScanRun | null) => {
    state = { run: next };
    listeners.forEach((listener) => listener());
  };
  return { scan, say, listeners };
}

describe('the check of how videos end as a task', () => {
  const checkedWords = { namespace: 'video', key: 'bulk.noticeChecked', params: { count: 3 } };
  const table: [ScanRunStatus, TaskState, string][] = [
    ['running', { is: 'running' }, 'stop,pause,open'],
    ['cooling', { is: 'paused', by: 'heat' }, 'stop,resume,open'],
    ['interrupted', { is: 'paused', by: 'system' }, 'stop,resume,open'],
    ['set-aside', { is: 'paused', by: 'user' }, 'stop,resume,open'],
    ['stopped', { is: 'stopped' }, 'retry,clear,open'],
    ['done', { is: 'done', result: checkedWords }, 'clear,open'],
  ];
  it.each(table)('says %s', (status, state, actions) => {
    const tasks = launch(fakePhone(), 'alex');
    const { scan } = fakeScan(run({ status }));
    connectEndingScan({ tasks, scan, ...card(true) });
    expect(tasks.get('ending-scan:1')).toMatchObject({
      state,
      progress: { type: 'units', done: 3, total: 12, unit: 'videos' },
      tier: { is: 'keeps-going', via: 'system-card' },
      canStop: actions.startsWith('stop'),
      canPause: status === 'running',
      confirmStop: false,
      home: { path: '/my-attempts' },
      notifyOnDone: 'never',
    });
    expect(tasks.actionNames('ending-scan:1')).toBe(actions);
  });

  it('needs the app open where the system keeps nothing running, and names sends only when it is done', () => {
    expect(endingScanRecord(run({ likely: 2 }), false)).toMatchObject({ tier: { is: 'needs-app-open' } });
    expect(endingScanRecord(run({ likely: 2 }), false).subtitle).toBeUndefined();
    expect(endingScanRecord(run({ likely: 2, status: 'done' }), false).subtitle).toEqual({
      namespace: 'video',
      key: 'bulk.watchSends',
      params: { count: 2 },
    });
  });

  it('needs the app open once the system takes its card away', () => {
    const tasks = launch(fakePhone(), 'alex');
    const system = card(true);
    connectEndingScan({ tasks, scan: fakeScan(run()).scan, ...system });
    expect(tasks.get('ending-scan:1')?.tier.is).toBe('keeps-going');
    system.lose();
    expect(tasks.get('ending-scan:1')?.tier).toEqual({ is: 'needs-app-open' });
    tasks.actions('ending-scan:1').open?.();
    expect(system.open).toHaveBeenCalledOnce();
  });

  it("calls the check's own functions", () => {
    const tasks = launch(fakePhone(), 'alex');
    const { scan, say } = fakeScan(run());
    connectEndingScan({ tasks, scan, ...card(true) });
    tasks.actions('ending-scan:1').stop?.();
    expect(scan.stop).toHaveBeenCalledOnce();
    tasks.actions('ending-scan:1').pause?.();
    expect(scan.setAside).toHaveBeenCalledExactlyOnceWith({ isPause: true });
    say(run({ status: 'cooling' }));
    tasks.actions('ending-scan:1').resume?.();
    say(run({ status: 'stopped' }));
    tasks.actions('ending-scan:1').retry?.();
    expect(scan.start).toHaveBeenCalledTimes(2);
    tasks.actions('ending-scan:1').clear?.();
    expect(scan.clearRun).toHaveBeenCalledOnce();
    say(null);
    expect(tasks.ids()).toEqual([]);
  });

  it('is the same row when it goes on, and another one for a new run', () => {
    const tasks = launch(fakePhone(), 'alex');
    const { scan, say } = fakeScan(run({ status: 'stopped' }));
    connectEndingScan({ tasks, scan, ...card(true) });
    say(run({ checked: 4 }));
    expect(tasks.ids()).toEqual(['ending-scan:1']);
    say(run({ id: '2' }));
    expect(tasks.ids()).toEqual(['ending-scan:2']);
  });

  it('changes nothing for a tick that says the same', () => {
    const tasks = launch(fakePhone(), 'alex');
    const { scan, say } = fakeScan(run());
    connectEndingScan({ tasks, scan, ...card(true) });
    const before = tasks.get('ending-scan:1');
    say(run({ updatedAt: NOW + 1000 }));
    expect(tasks.get('ending-scan:1')).toBe(before);
  });

  it('waits for the account, and saves no row', () => {
    const phone = fakePhone();
    const tasks = launch(phone);
    const { scan } = fakeScan(run({ status: 'stopped' }));
    connectEndingScan({ tasks, scan, ...card(true) });
    expect(tasks.ids()).toEqual([]);
    tasks.setOwner('alex');
    expect(tasks.ids()).toEqual(['ending-scan:1']);
    expect(launch(phone, 'alex').ids()).toEqual([]);
    tasks.setOwner('sam');
    expect(tasks.ids()).toEqual([]);
  });

  it('stops listening', () => {
    const { scan, listeners } = fakeScan(run());
    connectEndingScan({ tasks: launch(fakePhone(), 'alex'), scan, ...card(true) })();
    expect(listeners.size).toBe(0);
  });
});
