import { expect, it, vi } from 'vitest';
import { bringInto } from '../review-session';
import { sessionSendIds, sessionVideos } from '../session-videos';
import { fixture, project, testCatalog } from './fixtures';

vi.mock('expo-file-system', () => ({}));

const hour = 3_600_000;
const start = 1_700_000_000_000;
const session = { id: 'evening', startedAt: start, endedAt: start + 2 * hour };

async function library() {
  const { db, catalog } = await testCatalog();
  const save = (recordedAt: number, sessionId: string | null, state = 'ready', outcome: 'send' | 'try' = 'try') => {
    const clip = fixture({ recordedAt, sessionId, outcome });
    db.prepare('INSERT INTO clips(id,payload,revision,state) VALUES (?,?,?,?)').run(
      clip.id,
      JSON.stringify(clip),
      'r1',
      state,
    );
    return clip.id;
  };
  let next = 0;
  const wait = (filmedMs: number | null, sessionId?: string | null, state = 'ready') =>
    db
      .prepare(
        'INSERT INTO review(id,filmedMs,addedAt,durationMs,width,height,bytes,project,state) VALUES (?,?,1,1,1,1,1,?,?)',
      )
      .run(`w${next++}`, filmedMs, sessionId === undefined ? null : JSON.stringify({ ...project, sessionId }), state);
  return { count: (of = session) => sessionVideos(catalog.db, of), save, wait, db: catalog.db };
}

it('finds only local send candidates using the same session and recording window as the saved count', async () => {
  const { db, save } = await library();
  const explicit = save(start - 6 * hour, session.id, 'ready', 'send');
  const warmup = save(start - 0.75 * hour, null, 'ready', 'send');
  const cooldown = save(session.endedAt + 0.75 * hour, null, 'ready', 'send');
  save(session.endedAt + 0.75 * hour + 1, null, 'ready', 'send');
  save(start, 'another', 'ready', 'send');
  save(start, session.id, 'ready', 'try');
  for (const state of ['remote', 'missing', 'importing', 'removing', 'evicting']) {
    save(start, session.id, state, 'send');
  }
  expect(await sessionSendIds(db, session)).toEqual([explicit, warmup, cooldown]);
  expect(await sessionSendIds(db, { ...session, startedAt: null })).toEqual([explicit]);
  expect(await sessionSendIds(db, { ...session, endedAt: null })).toEqual([explicit]);
});

it('counts what was filmed during the session and what is filed under it, never older leftovers', async () => {
  const { count, save, wait } = await library();
  expect(await count()).toEqual({ waiting: 0, saved: 0 });
  // Warming up before the first log counts. Last week does not.
  wait(start - 0.5 * hour);
  wait(start - 2 * hour);
  wait(null);
  // Given a climb of this session by hand, whatever its clock says.
  wait(null, 'evening');
  wait(start + hour, 'other');
  wait(start + hour, undefined, 'importing');
  save(start + hour, null);
  save(start - 100 * hour, 'evening');
  save(start + hour, 'other');
  save(start + hour, 'evening', 'removing');
  expect(await count()).toEqual({ waiting: 2, saved: 2 });
});

it('counts a video without a recording time for the session it was imported from, and for no other', async () => {
  const { count, wait } = await library();
  wait(null);
  wait(start - 100 * hour);
  bringInto('evening', 'w0');
  // Its own clock says it is from another day.
  bringInto('evening', 'w1');
  expect(await count()).toEqual({ waiting: 1, saved: 0 });
  expect(await count({ ...session, id: 'other' })).toEqual({ waiting: 0, saved: 0 });
});

it('goes by the logs alone when the times are unknown', async () => {
  const { count, save, wait } = await library();
  wait(start);
  save(start, 'evening');
  expect(await count({ ...session, startedAt: null as unknown as number })).toEqual({ waiting: 0, saved: 1 });
});
