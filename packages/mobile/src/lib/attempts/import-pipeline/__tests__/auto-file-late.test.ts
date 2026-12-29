import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { aPhone, bridge, filmed, linking, minute, settle, tick } from './pipeline-phone';
import { newPass } from '../../check-questions/queue';
import { stopImport } from '../../import-job';
import type { AttemptProject } from '../../types';
import { pushBridge } from '../bridge';

// A video that becomes sure some time after the logbook was read, when that can be another logbook.

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));

beforeEach(() => {
  vi.useFakeTimers({ now: filmed + 60 * minute });
});
afterEach(() => {
  stopImport();
  pushBridge(null);
  vi.useRealTimers();
});

type World = Awaited<ReturnType<typeof aPhone>>;
const onTall: AttemptProject = {
  boardName: 'kilter',
  climbUuid: 'tall',
  climbName: 'Tall Order',
  layoutId: 8,
  angle: 40,
  isMirror: false,
  sessionId: null,
  tickUuid: 'tick',
};
const inReview = async (world: World) => (await world.archive.reviewClips()).map(({ id }) => id);

/** Two takes of one send log. Their answer to the second makes the first one sure. */
async function twoTakes() {
  const world = await aPhone();
  world.app.ticks = [tick({ status: 'send' })];
  await world.pipeline.start(linking(['one', 'two']));
  await settle();
  expect(world.saved()).toEqual([]);
  const [first, second] = await inReview(world);
  const answer = async () => {
    await world.archive.updateReview([second], { project: onTall, outcome: 'send' });
    await settle();
  };
  return { world, first, second, answer };
}

describe('something that becomes sure later', () => {
  it('is judged by the logbook of that moment, read in full', async () => {
    const { world, first, second, answer } = await twoTakes();
    const readBefore = world.readTicks.mock.calls.length;
    await answer();
    expect(world.readTicks.mock.calls.length).toBeGreaterThan(readBefore);
    expect(world.saved().map(({ id }) => id)).toEqual([first, second]);
  });

  it.each([
    ['the log was deleted', []],
    [
      'a rival log came in',
      [
        tick({ status: 'send' }),
        tick({ uuid: 'rival', climbUuid: 'rival', climbedAt: new Date(filmed).toISOString() }),
      ],
    ],
  ])('is not filed when %s since', async (_, ticks) => {
    const { world, first, answer } = await twoTakes();
    // Nothing tells the import about it, and it is well inside the minute and a half that a match was good for.
    await vi.advanceTimersByTimeAsync(20_000);
    world.app.ticks = ticks;
    await answer();
    expect(world.saved().map(({ id }) => id)).not.toContain(first);
    expect(await inReview(world)).toContain(first);
    expect(world.run()?.match?.needLook.has(first)).toBe(true);
  });

  it.each([
    ['the phone went offline', (world: World) => void (world.app.isOffline = true)],
    ['the providers of the app are gone', () => pushBridge(null)],
  ])('waits when %s, and is filed once that is over', async (_, lose) => {
    const { world, first, second, answer } = await twoTakes();
    lose(world);
    await answer();
    expect(world.saved()).toEqual([]);
    expect(await inReview(world)).toEqual([first, second]);
    expect(world.run()).toMatchObject({ phase: 'waiting', waitingFor: 'logbook' });
    world.app.isOffline = false;
    pushBridge(bridge(world.archive));
    await world.tell('network');
    expect(world.saved().map(({ id }) => id)).toEqual([first, second]);
  });
});

describe('a video that they left out', () => {
  it.each(['leftOut', 'skipped'] as const)('stays in review after a restart too (%s)', async (kind) => {
    const { world, first, second, answer } = await twoTakes();
    world.pipeline.setPass({ ...newPass, [kind]: new Set([first]) });
    await settle();
    world.restart();
    await world.pipeline.resume();
    await settle();
    await answer();
    expect(world.saved().map(({ id }) => id)).toEqual([second]);
    expect(await inReview(world)).toEqual([first]);
  });

  it('is not filed by an app that can not read what they left out', async () => {
    const { world, first } = await twoTakes();
    world.pipeline.setPass({ ...newPass, leftOut: new Set([first]) });
    await settle();
    world.db.prepare("UPDATE import_run_pass SET pass='{'").run();
    world.restart();
    expect(await world.pipeline.resume()).toBe('nothing');
    expect(world.saved()).toEqual([]);
  });
});
