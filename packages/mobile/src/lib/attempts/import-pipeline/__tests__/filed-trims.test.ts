import { afterEach, beforeEach, expect, it, vi } from 'vitest';
// First, because it mocks what the others load.
import { anIPhone, closeCheckPhone, openCheckPhone, reads } from './check-phone';
import { lookAtFile, settle, tick } from './pipeline-phone';

// A cut that a video gets when it is filed without a tap, and the way back to all of it.

vi.mock('react-native', async () => ({ AppState: (await import('./app-state')).appState }));
vi.mock('../../../share-video/look-at-video', () => ({ lookAtVideo: (uri: string) => lookAtFile(uri) }));

beforeEach(openCheckPhone);
afterEach(closeCheckPhone);

const WITH_CUT = { anchorMs: 8000, rank: 0.1, trimStartMs: 2000, trimEndMs: 9900 };
const whole = { startMs: 0, endMs: 11_000, coverMs: 0 };
async function filedWithCut() {
  const world = await anIPhone();
  world.app.ticks = [tick()];
  await world.bringIn(1);
  await reads[0].answer(WITH_CUT);
  const [id] = world.clipIds();
  expect(world.saved()).toMatchObject([{ id, startMs: 2000, endMs: 9900 }]);
  return { world, id };
}

it('says that it was cut, and leaves the file as long as it was', async () => {
  const { world, id } = await filedWithCut();
  expect(world.saved()[0].durationMs).toBe(11_000);
  expect(await world.pipeline.filedForYou()).toMatchObject([{ id, trimmedMs: 7900, refusal: null }]);
});

it('gives all of it back and stays filed, and can still be taken back as a whole', async () => {
  const { world, id } = await filedWithCut();
  expect(await world.pipeline.undoTrim(id)).toEqual({ isUndone: true });
  await settle();
  expect(world.saved()).toMatchObject([{ id, outcome: 'try', ...whole }]);
  expect(await world.pipeline.filedForYou()).toMatchObject([{ id, trimmedMs: null, refusal: null }]);
  // A second tap has nothing to do.
  expect(await world.pipeline.undoTrim(id)).toEqual({ isUndone: true });
  expect(await world.pipeline.undo(id)).toEqual({ isUndone: true });
  await settle();
  expect(world.saved()).toEqual([]);
  // The cut that they took off does not come back with the next save.
  expect(
    world.db
      .prepare('SELECT isTrimUsed AS used FROM review_endings')
      .all()
      .map((row) => ({ ...row })),
  ).toEqual([{ used: 0 }]);
});

it('says no when they changed it themselves, or when it is on its way to a post', async () => {
  const { world, id } = await filedWithCut();
  world.app.posting.add(id);
  expect(await world.pipeline.undoTrim(id)).toEqual({ isUndone: false, reason: 'posting' });
  world.app.posting.clear();
  await world.archive.update(id, { startMs: 1000, coverMs: 1000 });
  expect(await world.pipeline.filedForYou()).toMatchObject([{ trimmedMs: null }]);
  expect(await world.pipeline.undoTrim(id)).toEqual({ isUndone: false, reason: 'edited' });
  expect(world.saved()).toMatchObject([{ startMs: 1000 }]);
  expect(await world.pipeline.undoTrim('nobody')).toEqual({ isUndone: false, reason: 'not-filed' });
});
