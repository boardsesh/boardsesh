import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stopImport } from '../../import-job';
import { dropOldRuns, dropRuns, RunJournal } from '../journal';
import { createLoginMark, loginMark } from '../login-mark';
import { aPhone, copies, picks, settle } from './pipeline-phone';

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  stopImport();
  vi.useRealTimers();
});

const storage = () => {
  const kept = new Map<string, string>();
  return {
    getString: (key: string) => kept.get(key),
    set: vi.fn((key: string, mark: string | number | boolean | ArrayBuffer) => void kept.set(key, mark as string)),
    remove: vi.fn((key: string) => kept.delete(key)),
  };
};

describe('the mark of a login', () => {
  it('is the same after a restart, and another one after a sign-out', () => {
    const phone = storage();
    expect(createLoginMark(() => phone).current()).toBeNull();
    const first = createLoginMark(() => phone).make();
    const later = createLoginMark(() => phone);
    expect([later.current(), later.make()]).toEqual([first, first]);
    later.forget();
    expect(createLoginMark(() => phone).current()).toBeNull();
    expect(later.make()).not.toBe(first);
  });

  it('is gone for this launch when the phone does not let go of it', () => {
    const phone = storage();
    const mark = createLoginMark(() => phone);
    const first = mark.make();
    phone.remove.mockImplementation(() => {
      throw new Error('locked');
    });
    mark.forget();
    expect(mark.current()).toBeNull();
    expect(mark.make()).not.toBe(first);
  });
});

describe('a journal that could not be deleted at the sign-out', () => {
  async function leftBehind() {
    const world = await aPhone();
    await world.pipeline.start(picks(copies(2).intake));
    await settle();
    // What `ArchiveRuntime` does, on a file that is locked.
    loginMark.forget();
    const write = vi.spyOn(world.catalog.db, 'runAsync').mockRejectedValue(new Error('database is locked'));
    await expect(dropRuns(world.archive)).resolves.toBeUndefined();
    write.mockRestore();
    expect(world.storedRuns()).toHaveLength(1);
    world.restart();
    stopImport();
    return world;
  }

  it('is not read by the next login, and deleted when its library opens', async () => {
    const world = await leftBehind();
    expect(await new RunJournal(world.archive).read()).toBeNull();
    expect(await world.pipeline.resume()).toBe('nothing');
    await dropOldRuns(world.archive);
    expect([world.storedRuns(), world.storedVideos()]).toEqual([[], []]);
  });

  it('stays unread when that login has an import of its own mark', async () => {
    const world = await leftBehind();
    loginMark.make();
    expect(await new RunJournal(world.archive).read()).toBeNull();
    await dropOldRuns(world.archive);
    expect(world.storedRuns()).toEqual([]);
  });

  it('keeps the one of this login when its library opens again', async () => {
    const world = await aPhone();
    await world.pipeline.start(picks(copies(2).intake));
    await settle();
    await dropOldRuns(world.archive);
    expect(world.storedRuns()).toHaveLength(1);
  });
});
