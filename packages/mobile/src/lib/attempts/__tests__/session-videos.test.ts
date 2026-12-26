import { expect, it, vi } from 'vitest';
import { bringInto } from '../review-session';
import { sessionVideos } from '../session-videos';
import { fixture, project, testCatalog } from './fixtures';

vi.mock('expo-file-system', () => ({}));

const hour = 3_600_000;
const start = 1_700_000_000_000;
const session = { id: 'evening', startedAt: start, endedAt: start + 2 * hour };

async function library() {
  const { db, catalog } = await testCatalog();
  const save = (recordedAt: number, sessionId: string | null, state = 'ready') => {
    const clip = fixture({ recordedAt, sessionId });
    db.prepare('INSERT INTO clips(id,payload,revision,state) VALUES (?,?,?,?)').run(
      clip.id,
      JSON.stringify(clip),
      'r1',
      state,
    );
  };
  let next = 0;
  const wait = (filmedMs: number | null, sessionId?: string | null, state = 'ready') =>
    db
      .prepare(
        'INSERT INTO review(id,filmedMs,addedAt,durationMs,width,height,bytes,project,state) VALUES (?,?,1,1,1,1,1,?,?)',
      )
      .run(`w${next++}`, filmedMs, sessionId === undefined ? null : JSON.stringify({ ...project, sessionId }), state);
  return { count: (of = session) => sessionVideos(catalog.db, of), save, wait };
}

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
