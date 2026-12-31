import { afterEach, beforeEach, expect, it, vi } from 'vitest';
// First, because it mocks what the others load.
import { anIPhone, closeCheckPhone, openCheckPhone, reads } from './check-phone';
import { lookAtFile, settle, tick } from './pipeline-phone';
import { callAttempt } from '../attempt-after-all';
import { filedClips } from '../filings';

// "It was an attempt" on the page before Post, about a send that the import filed.

vi.mock('react-native', async () => ({ AppState: (await import('./app-state')).appState }));
vi.mock('../../../share-video/look-at-video', () => ({ lookAtVideo: (uri: string) => lookAtFile(uri) }));

beforeEach(openCheckPhone);
afterEach(closeCheckPhone);

async function filedSend() {
  const world = await anIPhone();
  world.app.ticks = [tick({ status: 'send' })];
  await world.bringIn(1);
  await reads[0].answer({ anchorMs: 8000, rank: 0.95 });
  const [id] = world.clipIds();
  await world.catalog.db.runAsync('INSERT OR IGNORE INTO post_finish_checks(id) VALUES (?)', [id]);
  const before = (await world.catalog.find(id))?.payload;
  expect(world.saved()).toMatchObject([{ id, outcome: 'send', filedBy: { label: 'auto' } }]);
  return { world, id, before };
}
const provenances = (world: Awaited<ReturnType<typeof filedSend>>['world']) =>
  world.db
    .prepare('SELECT provenance FROM import_run_videos')
    .all()
    .map(({ provenance }) => provenance);

it('is their answer from then on, and what was filed can still be taken back', async () => {
  const { world, id } = await filedSend();
  await callAttempt(world.archive, id);
  await settle();
  expect(world.saved()).toMatchObject([{ id, outcome: 'try', filedBy: { climb: 'log', label: 'user' } }]);
  expect(await world.pipeline.filedForYou()).toMatchObject([
    { id, outcome: 'try', by: { climb: 'log', label: 'user' }, refusal: null },
  ]);
  expect(await world.pipeline.undo(id)).toEqual({ isUndone: true });
});

it('can also be taken back when the climb was theirs, and only the result was filed for them', async () => {
  const { world, id } = await filedSend();
  // As filing writes it down for a video whose climb they picked.
  const filedBy = JSON.stringify({ climb: 'user', label: 'auto' });
  await world.catalog.db.runAsync("UPDATE clips SET payload=json_set(payload,'$.filedBy',json(?)) WHERE id=?", [
    filedBy,
    id,
  ]);
  const { payload } = (await world.catalog.find(id)) ?? {};
  await world.catalog.db.runAsync("UPDATE import_filings SET climb='user',payload=? WHERE id=?", [payload ?? '', id]);
  expect(await world.pipeline.filedForYou()).toMatchObject([{ id, refusal: null }]);
  await callAttempt(world.archive, id);
  await settle();
  expect(world.saved()).toMatchObject([{ id, outcome: 'try', filedBy: { climb: 'user', label: 'user' } }]);
  expect(await world.pipeline.filedForYou()).toMatchObject([{ id, outcome: 'try', doubt: false, refusal: null }]);
  // It has their answer, so no check of how it ends has a say in it.
  const [{ run }] = await world.catalog.db.getAllAsync<{ run: string }>('SELECT run FROM import_filings', []);
  expect(await filedClips(world.archive, run)).toEqual([]);
  expect(await world.pipeline.undo(id)).toEqual({ isUndone: true });
});

it('goes back to the send that nobody looked at', async () => {
  const { world, id, before } = await filedSend();
  const undo = await callAttempt(world.archive, id);
  expect(await undo()).toBe(true);
  await settle();
  expect((await world.catalog.find(id))?.payload).toBe(before);
  expect(await world.archive.run(() => world.catalog.byIds([id]))).toMatchObject([
    { outcome: 'send', checkFinishBeforePost: true },
  ]);
  expect([await world.pipeline.filedForYou(), provenances(world)]).toMatchObject([
    [{ id, outcome: 'send', by: { climb: 'log', label: 'auto' }, refusal: null }],
    ['auto'],
  ]);
  expect(await world.pipeline.undo(id)).toEqual({ isUndone: true });
});

it('leaves one alone that they changed since', async () => {
  const { world, id } = await filedSend();
  const undo = await callAttempt(world.archive, id);
  await world.archive.update(id, { startMs: 1000, coverMs: 1000 });
  expect(await undo()).toBe(false);
  expect(world.saved()).toMatchObject([{ outcome: 'try', startMs: 1000 }]);
});

it('does not make up for a change from before it', async () => {
  const { world, id } = await filedSend();
  await world.archive.update(id, { startMs: 1000, coverMs: 1000 });
  await callAttempt(world.archive, id);
  expect(await world.pipeline.undo(id)).toEqual({ isUndone: false, reason: 'edited' });
});
