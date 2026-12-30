import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// First: it stands in for the phone's files, also in `import-job`.
import { aPhone, copies, filmed, lookAtFile, minute, picks, settle } from './pipeline-phone';
import { here } from '../../__tests__/linked-archive';
import { linked } from '../../__tests__/linked-phone';
import { stopImport } from '../../import-job';
import type { PipelineOpening } from '../state';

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

const climb = {
  boardName: 'kilter',
  climbUuid: 'mine',
  climbName: 'My project',
  layoutId: 8,
  angle: 35,
  isMirror: false,
  sessionId: null,
  tickUuid: null,
};
const preset = { climb };
const onClimb = { project: climb, outcome: null };
type Phone = Awaited<ReturnType<typeof aPhone>>;

/** The climb never gets written, as when the app dies between a video landing and that write. */
function loseTheWrite(world: Phone) {
  const { db } = world.catalog;
  const run = db.runAsync.bind(db);
  return vi
    .spyOn(db, 'runAsync')
    .mockImplementation((sql, params) =>
      sql.startsWith('UPDATE review SET project') ? Promise.reject(new Error('killed')) : run(sql, params),
    );
}

describe('every video that came in ends on the preset climb', () => {
  it('when the run is stopped, also one whose copy lands after the stop', async () => {
    const world = await aPhone();
    const { intake, land } = copies(3);
    await world.pipeline.start(picks(intake), { preset });
    await land(0);
    expect(await world.archive.reviewClips()).toMatchObject([onClimb]);
    world.pipeline.stop();
    await land(1);
    expect(world.run()?.phase).toBe('stopped');
    const clips = await world.archive.reviewClips();
    expect(clips.every(({ project, outcome }) => project?.climbUuid === 'mine' && outcome === null)).toBe(true);
    expect(world.storedVideos()[0]).toMatchObject({ state: 'landed', provenance: 'user' });
  });

  it('when the rest of the copies fail', async () => {
    const world = await aPhone();
    const { intake, land, fail } = copies(2);
    await world.pipeline.start(picks(intake), { preset });
    await land(0);
    await fail(1, 'unreadable');
    expect(await world.archive.reviewClips()).toMatchObject([onClimb]);
  });

  it('after a restart that cut the run short', async () => {
    const world = await aPhone();
    const { intake, land } = copies(2);
    await world.pipeline.start(picks(intake), { preset });
    const lost = loseTheWrite(world);
    await land(0);
    expect(await world.archive.reviewClips()).toMatchObject([{ project: null }]);
    lost.mockRestore();
    world.restart();
    stopImport();
    await world.pipeline.resume();
    await settle();
    expect(await world.archive.reviewClips()).toMatchObject([onClimb]);
    expect(world.run()?.videos[0].provenance).toBe('user');
  });

  it('after a restart of a run that was stopped, which is not taken up again', async () => {
    const world = await aPhone();
    const { intake, land } = copies(2);
    await world.pipeline.start(picks(intake), { preset });
    const lost = loseTheWrite(world);
    await land(0);
    world.pipeline.stop();
    await settle();
    lost.mockRestore();
    world.restart();
    expect(await world.pipeline.resume()).toBe('nothing');
    expect(await world.archive.reviewClips()).toMatchObject([onClimb]);
  });

  it.each(['while the run is at work', 'after it was stopped'])('when Photos access brings it %s', async (when) => {
    const video = linked('late', {}, filmed);
    let close = () => {};
    const world = await aPhone({
      giveAccess: () =>
        new Promise((resolve) => {
          close = () => {
            here(video);
            resolve([video]);
          };
        }),
    });
    world.app.room = 0;
    const withoutAccess = async ({ ask, onPicked }: PipelineOpening) => {
      onPicked(1);
      await ask({ about: 'access', count: 1, bytes: 100 });
      return copies(0).intake;
    };
    await world.pipeline.start(withoutAccess, { preset });
    await settle();
    void world.pipeline.answer({ about: 'photos-access', answer: 'give-access' });
    await settle();
    if (when === 'after it was stopped') {
      world.pipeline.stop();
    }
    close();
    await settle();
    expect(await world.archive.reviewClips()).toMatchObject([onClimb]);
  });
});
