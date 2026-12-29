import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { here } from '../../__tests__/linked-archive';
import { linked } from '../../__tests__/linked-phone';
import { stopImport } from '../../import-job';
import { sessionItCameFrom } from '../../review-session';
import type { PipelineOpening } from '../state';
import { aPhone, copies, filmed, linking, lookAtFile, minute, settle, tick } from './pipeline-phone';

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('../../../share-video/look-at-video', () => ({ lookAtVideo: (uri: string) => lookAtFile(uri) }));

beforeEach(() => {
  vi.useFakeTimers({ now: filmed + 60 * minute });
});
afterEach(() => {
  stopImport();
  vi.useRealTimers();
});

/** A pick of videos that Boardsesh may not open, without room for copies. */
const withoutAccess =
  (count: number) =>
  async ({ ask, onPicked }: PipelineOpening) => {
    onPicked(count);
    await ask({ about: 'access', count, bytes: 100 * count });
    return copies(0).intake;
  };

/** Every answer to the Photos question adds one more video. */
async function askingForAccess(count: number) {
  let added = 0;
  const giveAccess = vi.fn(async () => {
    const video = linked(`given-${added}`, {}, filmed + added * 1000);
    added += 1;
    here(video);
    return [video];
  });
  const world = await aPhone({ giveAccess });
  world.app.room = 0;
  world.app.ticks = [tick()];
  const session = { id: 'evening', startedAt: null, endedAt: null };
  await world.pipeline.start(withoutAccess(count), { session });
  await settle();
  expect(world.run()).toMatchObject({ phase: 'waiting', questions: [{ about: 'photos-access', count }] });
  const give = async () => {
    void world.pipeline.answer({ about: 'photos-access', answer: 'give-access' });
    await settle();
  };
  return { world, give, giveAccess };
}
type World = Awaited<ReturnType<typeof askingForAccess>>['world'];
const clipAt = (world: World, place: number) => world.run()?.videos[place].clipId ?? '';
const matched = (world: World) => [...(world.run()?.match?.sure ?? []), ...(world.run()?.match?.needLook ?? [])];

describe('videos that get access while the run is at work', () => {
  it('are fetched and matched after the ones that are being fetched', async () => {
    const { world, give } = await askingForAccess(2);
    const fetched = new Set<string>();
    vi.spyOn(world.app.onlyInCloud, 'has').mockImplementation((id) => !fetched.has(id));
    const bringAt = async (place: number) => {
      fetched.add(clipAt(world, place));
      world.bring(clipAt(world, place));
      await settle();
    };
    await give();
    expect(world.run()?.phase).toBe('fetching-cloud');
    await give();
    expect(world.states()).toEqual(['landed', 'landed']);
    const phases: (string | undefined)[] = [];
    world.pipeline.subscribe(() => phases.push(world.run()?.phase));
    await bringAt(0);
    expect(world.run()?.phase).toBe('fetching-cloud');
    await bringAt(1);
    expect(world.run()).toMatchObject({ phase: 'ready', progress: { 'fetching-cloud': { done: 2, total: 2 } } });
    expect(matched(world)).toHaveLength(2);
    expect(world.saved()).toHaveLength(2);
    // It was never done in between. What it files after that tells once more, in the same phase.
    expect(phases.slice(phases.indexOf('ready')).every((phase) => phase === 'ready')).toBe(true);
  });

  it('are matched after the ones that are being matched', async () => {
    const { world, give } = await askingForAccess(2);
    let read = () => {};
    world.readTicks.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          read = () => resolve([tick()]);
        }),
    );
    await give();
    expect(world.run()?.phase).toBe('matching');
    await give();
    read();
    await settle();
    expect(world.run()?.phase).toBe('ready');
    expect(matched(world).sort()).toEqual([clipAt(world, 0), clipAt(world, 1)].sort());
    // The first pass leaves the filing to the second, or files its own. Nothing is left behind or filed twice.
    expect(world.saved()).toHaveLength(2);
    expect(world.run()?.filing).toMatchObject({ autoFiled: 2, needsLook: 0 });
  });
});

describe('a run that is stopped while it waits for something', () => {
  it('fetches nothing when that was the list of its videos', async () => {
    const world = await aPhone();
    const read = world.archive.reviewClips.bind(world.archive);
    let go = () => {};
    vi.spyOn(world.archive, 'reviewClips').mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        go = resolve;
      });
      return read();
    });
    await world.pipeline.start(linking(['one'], { onLinked: ([id]) => world.app.onlyInCloud.add(id) }));
    await settle();
    world.pipeline.stop();
    expect(world.run()?.phase).toBe('stopped');
    go();
    await settle();
    expect(world.run()?.phase).toBe('stopped');
    expect(world.storedRuns()).toMatchObject([{ phase: 'stopped' }]);
  });

  it('stays stopped when that was the access to Photos, and the videos still belong to its session', async () => {
    const { world, give, giveAccess } = await askingForAccess(2);
    const video = linked('late', {}, filmed);
    here(video);
    let close = () => {};
    giveAccess.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          close = () => resolve([video]);
        }),
    );
    await give();
    world.pipeline.stop();
    close();
    await settle();
    expect(world.run()).toMatchObject({ phase: 'stopped', questions: [] });
    const [clip] = await world.archive.reviewClips();
    expect(sessionItCameFrom(clip.id)).toBe('evening');
  });

  it('stays stopped when the pick fails after that', async () => {
    const world = await aPhone();
    let fail = () => {};
    const starting = world.pipeline.start(({ onPicked }) => {
      onPicked(2);
      return new Promise((_, reject) => {
        fail = () => reject(new Error('no'));
      });
    });
    await settle();
    world.pipeline.stop();
    fail();
    await starting;
    expect(world.run()?.phase).toBe('stopped');
  });
});
