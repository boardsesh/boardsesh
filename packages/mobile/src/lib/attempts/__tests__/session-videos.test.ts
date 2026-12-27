import { expect, it, vi } from 'vitest';
import { bringInto } from '../review-session';
import { sessionSendIds, sessionVideos } from '../session-videos';
import type { Undated } from '../types';
import { fixture, project, testCatalog } from './fixtures';

vi.mock('expo-file-system', () => ({}));

const hour = 3_600_000;
const start = 1_700_000_000_000;
const session = { id: 'evening', startedAt: start, endedAt: start + 2 * hour };

async function library() {
  const { db, catalog } = await testCatalog();
  const save = (
    recordedAt: number,
    sessionId: string | null,
    state = 'ready',
    outcome: 'send' | 'try' = 'try',
    undated?: Undated,
  ) => {
    const clip = fixture({ recordedAt, sessionId, outcome, undated });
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
  return { count: (of = session) => sessionVideos(catalog.db, of), save, wait, db: catalog.db, catalog };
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

it('has the sends that nobody knows a time of after the others, from this session only', async () => {
  const { db, save } = await library();
  // By the time it came in it would be the first.
  const unknown = save(start - 0.5 * hour, null, 'ready', 'send', { sessionId: session.id });
  const filmed = save(start + hour, null, 'ready', 'send');
  save(start + hour, null, 'ready', 'send', { sessionId: null });
  expect(await sessionSendIds(db, session)).toEqual([filmed, unknown]);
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

it('lists exactly the videos that it counts, with or without known times', async () => {
  const { catalog, count, save } = await library();
  const lists = async (of: Parameters<typeof count>[0]) => {
    const query = { session: of };
    const ids = (await catalog.list(query)).map(({ id }) => id);
    expect([(await count(of)).saved, (await catalog.extent(query)).count]).toEqual([ids.length, ids.length]);
    return ids;
  };
  const filmedThen = save(start + hour, null);
  const filed = save(start - 100 * hour, 'evening');
  const elsewhere = save(start + 0.5 * hour, 'evening', 'remote', 'send');
  const missing = save(start + 0.25 * hour, 'evening', 'missing');
  save(start + hour, 'other');
  save(start + hour, 'evening', 'removing');
  save(start + 100 * hour, null);
  expect(await lists(session)).toEqual([filmedThen, elsewhere, missing, filed]);
  const unknown = { ...session, startedAt: null as unknown as number };
  expect(await lists(unknown)).toEqual([elsewhere, missing, filed]);
  expect(await lists({ ...session, id: 'nothing', startedAt: 1, endedAt: 2 })).toEqual([]);
  // A filter goes on top of it.
  expect((await catalog.list({ session, outcome: 'send' })).map(({ id }) => id)).toEqual([elsewhere]);
  expect((await catalog.list({ session, limit: 1, offset: 1 })).map(({ id }) => id)).toEqual([elsewhere]);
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
