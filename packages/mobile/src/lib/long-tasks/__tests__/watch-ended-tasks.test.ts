import { describe, expect, it, vi } from 'vitest';
import { watchEndedTasks, type EndedTasksIO } from '../watch-ended-tasks';
import { failed, fakePhone, launch, NOW, stopped, task } from './task-fixture';

vi.mock('react-native', () => ({ AppState: { currentState: 'active', addEventListener: vi.fn() } }));
vi.mock('../../analytics', () => ({ track: vi.fn() }));

function setUp({ isOn = true, phone = fakePhone() } = {}) {
  const tasks = launch(phone);
  const app = { isAway: false, goAway: () => {} };
  const send = vi.fn<EndedTasksIO['send']>();
  const subscribeIds = vi.spyOn(tasks, 'subscribeIds');
  const onAway = vi.fn((listener: () => void) => {
    app.goAway = () => {
      app.isAway = true;
      listener();
    };
    return () => {
      app.goAway = () => {};
    };
  });
  const leave = watchEndedTasks({
    tasks,
    isOn: () => isOn,
    isAway: () => app.isAway,
    onAway,
    send,
    now: () => NOW,
  });
  const outcomes = () => send.mock.calls.map(([, properties]) => properties.outcome);
  return { tasks, app, send, leave, outcomes, subscribeIds, onAway };
}

const done = (id: string) => task(id, { state: { is: 'done' }, endedAt: NOW });

describe('the watcher of ended tasks', () => {
  it('sends each task once when it ends', () => {
    const { tasks, send, outcomes } = setUp();
    tasks.setOwner('alex');
    tasks.upsert(task('a'));
    tasks.upsert(task('b'));
    tasks.upsert(done('a'));
    tasks.upsert(done('a'));
    tasks.upsert(stopped('b'));
    tasks.remove('a');
    expect(outcomes()).toEqual(['done', 'stopped']);
    expect(send.mock.calls[0]?.[0]).toBe('Long Task Ended');
  });

  it('says nothing for rows restored from disk, also after the account changes', () => {
    const phone = fakePhone();
    launch(phone, 'alex').upsert(failed('a'));
    const { tasks, send } = setUp({ phone });
    tasks.setOwner('alex');
    expect(tasks.get('a')?.state.is).toBe('failed');
    tasks.setOwner('sam');
    tasks.setOwner('alex');
    tasks.upsert(failed('a'));
    expect(send).not.toHaveBeenCalled();
  });

  it('sends again for a retry of a restored row', () => {
    const phone = fakePhone();
    launch(phone, 'alex').upsert(failed('a'));
    const { tasks, outcomes } = setUp({ phone });
    tasks.setOwner('alex');
    tasks.upsert(task('a'));
    tasks.upsert(failed('a'));
    expect(outcomes()).toEqual(['failed']);
  });

  it('starts over for a row that was removed and came back', () => {
    const { tasks, outcomes } = setUp();
    tasks.setOwner('alex');
    tasks.upsert(task('a'));
    tasks.remove('a');
    tasks.upsert(done('a'));
    expect(outcomes()).toEqual([]);
  });

  it('marks every task at work when the app goes away', () => {
    const { tasks, app, send } = setUp();
    tasks.setOwner('alex');
    tasks.upsert(task('a'));
    app.goAway();
    app.isAway = false;
    tasks.upsert(done('a'));
    expect(send.mock.calls[0]?.[1]).toMatchObject({ was_away: true, ended_away: false });
  });

  it('stops listening when it is left', () => {
    const { tasks, send, leave } = setUp();
    tasks.setOwner('alex');
    tasks.upsert(task('a'));
    leave();
    tasks.upsert(done('a'));
    expect(send).not.toHaveBeenCalled();
  });

  it('does not listen with the flag off', () => {
    const { tasks, send, subscribeIds, onAway } = setUp({ isOn: false });
    tasks.setOwner('alex');
    tasks.upsert(task('a'));
    tasks.upsert(done('a'));
    expect(subscribeIds).not.toHaveBeenCalled();
    expect(onAway).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
});
