import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { files } from '../../__tests__/linked-archive';
import { fakeOpenings } from '../../__tests__/fake-opening';
import { aPhone, copies, filmed, linking, lookAtFile, minute, picks, settle, tick } from './pipeline-phone';
import { CloudDownloads } from '../../cloud-downloads';
import { startImport, stopImport } from '../../import-job';
import type { StartOptions } from '../state';

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('../../../share-video/look-at-video', () => ({ lookAtVideo: (uri: string) => lookAtFile(uri) }));
vi.mock('@react-native-community/netinfo', () => {
  const wifi = { type: 'wifi', details: null, isConnected: true };
  return {
    default: {
      refresh: async () => wifi,
      addEventListener: (hear: (network: object) => void) => {
        hear(wifi);
        return () => {};
      },
    },
  };
});

beforeEach(() => {
  vi.useFakeTimers({ now: filmed + 60 * minute });
});
afterEach(() => {
  stopImport();
  vi.useRealTimers();
});

const climb = (climbUuid: string) => ({
  boardName: 'kilter',
  climbUuid,
  climbName: climbUuid,
  layoutId: 8,
  angle: 35,
  isMirror: false,
  sessionId: null,
  tickUuid: null,
});
const preset = { climb: climb('preset'), outcome: 'send' } as const;

/** The app ended while two copies were on their way, with the first in. */
async function ended(options: StartOptions = {}) {
  const world = await aPhone();
  world.app.ticks = [tick()];
  const { intake, land } = copies(2);
  await world.pipeline.start(picks(intake), options);
  await land(0);
  world.restart();
  stopImport();
  await settle();
  return world;
}
/** One that the review brought in. */
async function another(world: Awaited<ReturnType<typeof aPhone>>) {
  files.set('cache/other', 1);
  const source = { uri: 'cache/other', width: 1, height: 1, durationMs: 2000, recordedAt: filmed + 9 * minute };
  const { id } = await world.archive.importForReview(source);
  return id;
}

describe('a preset after a restart', () => {
  it('never reaches a video of another import', async () => {
    const world = await ended({ preset });
    const other = await another(world);
    await world.pipeline.resume();
    await settle();
    expect(world.states()).toEqual(['landed', 'lost']);
    expect(world.run()?.match?.sure.has(other)).toBe(false);
    const clips = await world.archive.reviewClips();
    expect(clips.find(({ id }) => id === other)).toMatchObject({ project: null, outcome: null });
    expect(clips.find(({ id }) => id !== other)).toMatchObject({ project: preset.climb, outcome: 'send' });
  });

  it('still writes no result when none was given', async () => {
    const world = await ended({ preset: { climb: preset.climb } });
    await world.pipeline.resume();
    await settle();
    expect(world.run()?.preset).toEqual({ climb: preset.climb });
    expect(await world.archive.reviewClips()).toMatchObject([{ project: preset.climb, outcome: null }]);
  });

  it('leaves the climb and the label that they gave meanwhile', async () => {
    const world = await ended({ preset });
    const [{ id }] = await world.archive.reviewClips();
    // It came in with the preset on it; they moved it and took the result off.
    await world.archive.updateReview([id], { project: climb('theirs'), outcome: null });
    await world.pipeline.resume();
    await settle();
    expect(await world.archive.reviewClips()).toMatchObject([{ project: climb('theirs'), outcome: null }]);
    expect([...(world.run()?.match?.needLook ?? [])]).toEqual([id]);
    expect(world.run()?.videos[0].provenance).toBe('user');
    await world.archive.updateReview([id], { project: null, outcome: 'try' });
    world.restart();
    await world.pipeline.resume();
    await settle();
    expect(await world.archive.reviewClips()).toMatchObject([{ project: preset.climb, outcome: 'try' }]);
  });
});

it('writes the run and its videos together or not at all', async () => {
  const world = await aPhone();
  const { db } = world.catalog;
  const run = db.runAsync.bind(db);
  vi.spyOn(db, 'runAsync').mockImplementation((sql, params) =>
    sql.startsWith('INSERT INTO import_run_videos') ? Promise.reject(new Error('killed')) : run(sql, params),
  );
  await world.pipeline.start(picks(copies(2).intake));
  await settle();
  expect([world.storedRuns(), world.storedVideos()]).toEqual([[], []]);
});

describe('a pick while the last run comes back', () => {
  it('gives that one its turn when they back out', async () => {
    const world = await ended();
    let close = () => {};
    const starting = world.pipeline.start(
      () =>
        new Promise((resolve) => {
          close = () => resolve(null);
        }),
    );
    expect(await world.pipeline.resume()).toBe('busy');
    close();
    expect(await starting).toBe('dismissed');
    await settle();
    expect(world.states()).toEqual(['landed', 'lost']);
    expect(world.run()?.phase).toBe('needs-look');
  });

  it.each(['before', 'after'])('gives it its turn when they back out %s the journal was read', async (when) => {
    const world = await ended();
    const resuming = world.pipeline.resume();
    const starting = world.pipeline.start(async () => {
      if (when === 'after') {
        await settle();
      }
      return null;
    });
    await settle();
    await Promise.all([resuming, starting]);
    await settle();
    expect(world.states()).toEqual(['landed', 'lost']);
  });

  it('takes its place when something was picked, and nothing brings the old one back', async () => {
    const world = await ended();
    const [before] = world.storedRuns();
    const resuming = world.pipeline.resume();
    const { intake, land } = copies(1);
    const [resumed, started] = await Promise.all([resuming, world.pipeline.start(picks(intake)), settle()]);
    expect([resumed, started]).toEqual(['busy', 'started']);
    await land(0, { filmedMs: filmed + 20 * minute });
    expect(world.states()).toEqual(['landed']);
    await world.tell('front');
    expect(world.states()).toEqual(['landed']);
    expect(world.storedRuns()).toMatchObject([{ id: world.run()?.id }]);
    expect(world.run()?.id).not.toBe(before.id);
  });

  it('waits until the review is through with its own import, and then comes back by itself', async () => {
    const world = await ended();
    const others = copies(1);
    await startImport(world.archive, async () => others.intake);
    expect(await world.pipeline.resume()).toBe('busy');
    await settle();
    expect(world.run()).toBeNull();
    await others.land(0, { filmedMs: filmed + 20 * minute });
    expect(world.states()).toEqual(['landed', 'lost']);
  });
});

it('gets videos from iCloud through the real downloads, and asks only about its own', async () => {
  const openings = fakeOpenings();
  const downloads = new Map<object, CloudDownloads>();
  const world = await aPhone({
    cloud: (archive) => {
      vi.spyOn(archive, 'openVideo').mockImplementation(openings.openVideo);
      const made = downloads.get(archive) ?? new CloudDownloads(archive);
      downloads.set(archive, made);
      return made;
    },
  });
  world.app.ticks = [tick()];
  await another(world);
  await world.pipeline.start(linking(['one', 'two']));
  await settle();
  expect(openings.asked).toMatchObject([{ network: false }]);
  openings.asked[0].fails('cloud');
  await settle();
  openings.asked.filter(({ network }) => !network)[1].opens('file:///two.mov');
  await settle();
  const fetching = openings.asked.filter(({ network }) => network);
  expect(fetching.map(({ id }) => id)).toEqual([openings.asked[0].id]);
  expect(world.run()).toMatchObject({ phase: 'fetching-cloud', progress: { 'fetching-cloud': { done: 0, total: 1 } } });
  fetching[0].opens('file:///one.mov');
  await settle();
  expect(world.run()).toMatchObject({ phase: 'ready', progress: { 'fetching-cloud': { done: 1, total: 1 } } });
});
