import { describe, expect, it } from 'vitest';
import { fixture, project, testCatalog } from './fixtures';
import { isNameless } from '../catalog';
import { linkedBytes, readClip, type Attempt, type AttemptQuery } from '../types';

describe('Private video index', () => {
  it('opens a v1 library from before finish reminders without marking old videos', async () => {
    const { catalog, db } = await testCatalog();
    db.exec('DROP TRIGGER forget_post_finish_check; DROP TABLE post_finish_checks');
    const clip = fixture({ outcome: 'send' });
    await catalog.stage(clip);
    await catalog.setState(clip.id, 'ready');
    const original = db.prepare('SELECT payload,revision FROM clips').get();
    await catalog.initialize('owner');
    expect(await catalog.byIds([clip.id])).toEqual([{ ...clip, local: true, cloud: false }]);
    expect(db.prepare('SELECT payload,revision FROM clips').get()).toEqual(original);
    db.close();
  });

  it('survives re-opening and rejects another owner and future schemas without resetting', async () => {
    const { db, catalog } = await testCatalog();
    const clip = fixture();
    await catalog.stage(clip);
    expect(await catalog.list(project)).toEqual([]);
    expect(await catalog.pending()).toHaveLength(1);
    await catalog.setState(clip.id, 'ready');
    await catalog.initialize('owner');
    await expect(catalog.initialize('other')).rejects.toThrow();
    db.exec('PRAGMA user_version=2');
    await expect(catalog.initialize('owner')).rejects.toThrow();
    expect(await catalog.list(project)).toEqual([{ ...clip, local: true, cloud: false }]);
    db.close();
  });
  it('keeps every video of a library from before the names, and puts a found name beside its video', async () => {
    const { db, catalog } = await testCatalog();
    db.exec('DROP INDEX nameless; DROP TABLE climb_names');
    const save = (over: Partial<Attempt>, state = 'ready') => {
      const clip = fixture(over);
      db.prepare('INSERT INTO clips(id,payload,revision,state) VALUES(?,?,1,?)').run(
        clip.id,
        JSON.stringify(clip),
        state,
      );
      return clip.id;
    };
    const ids = [save({ climbName: 'Unknown Climb' }), save({ climbName: '' }), save({ climbName: 'My own name' })];
    const kept = db.prepare('SELECT payload,revision FROM clips ORDER BY rowid').all();
    await catalog.initialize('owner');
    const namesOf = async () => {
      const clips = await catalog.byIds(ids);
      return ids.map((id) => clips.find((clip) => clip.id === id)?.climbName);
    };
    expect(await namesOf()).toEqual(['Unknown Climb', '', 'My own name']);
    db.prepare("INSERT INTO climb_names VALUES('kilter','climb','The ridge')").run();
    expect(await namesOf()).toEqual(['The ridge', 'The ridge', 'My own name']);
    expect((await catalog.list(project)).map(({ climbName }) => climbName).sort()).toEqual([
      'My own name',
      'The ridge',
      'The ridge',
    ]);
    expect(await catalog.usage()).toMatchObject([{ climbName: 'My own name', count: 3 }]);
    // The videos themselves are as they were, so nothing goes out to personal storage.
    expect(db.prepare('SELECT payload,revision FROM clips ORDER BY rowid').all()).toEqual(kept);
    db.close();
  });
  it('gives a found name to the climb of that board only', async () => {
    const { db, catalog } = await testCatalog();
    for (const boardName of ['kilter', 'tension']) {
      const clip = fixture({ boardName, climbName: '' });
      await catalog.stage(clip);
      await catalog.setState(clip.id, 'ready');
    }
    db.prepare("INSERT INTO climb_names VALUES('tension','climb','The ridge')").run();
    const named = (await catalog.list({})).map(({ boardName, climbName }) => [boardName, climbName]);
    expect(Object.fromEntries(named)).toEqual({ kilter: '', tension: 'The ridge' });
    db.close();
  });
  it('finds the few videos without a name by their index', async () => {
    const { db } = await testCatalog();
    const plan = db.prepare(`EXPLAIN QUERY PLAN SELECT id FROM clips WHERE ${isNameless('payload')}`).all();
    expect(JSON.stringify(plan)).toContain('USING INDEX nameless');
    db.close();
  });
  it('keeps ten physical tries per offline tick, across dates and orientations', async () => {
    const { db, catalog } = await testCatalog();
    const before = fixture().recordedAt;
    for (let index = 0; index < 10; index++) {
      const clip = fixture({
        attemptNumber: await catalog.nextNumber(project),
        recordedAt: before + index,
        isMirror: index % 2 === 1,
        angle: index < 6 ? 40 : 35,
      });
      await catalog.stage(clip);
      await catalog.setState(clip.id, 'ready');
      await catalog.change(clip.id, { ...clip, tickUuid: 'queued-tick', outcome: index === 9 ? 'send' : 'try' }, index);
    }
    const scope = { boardName: project.boardName, climbUuid: project.climbUuid, tickUuid: 'queued-tick' };
    expect(await catalog.list(scope)).toHaveLength(10);
    expect(await catalog.list({ ...scope, angle: 40, until: before + 5 })).toHaveLength(5);
    expect(await catalog.list({ ...scope, outcome: 'send' })).toMatchObject([{ attemptNumber: 10, isMirror: true }]);
    expect(await catalog.list({ ...scope, outcome: 'try' })).toHaveLength(9);
    expect(await catalog.extent(scope)).toEqual({ count: 10, angles: [35, 40] });
    expect(await catalog.usage()).toMatchObject([{ count: 10, localBytes: 150000000, cloudBytes: 0, sends: 1 }]);
    expect(await catalog.list({ ...scope, boardName: 'tension' })).toHaveLength(0);
    db.close();
  });
  it('names every video of a list that plays from their photos, however many there are', async () => {
    const { db, catalog } = await testCatalog();
    const linked: string[] = [];
    for (let index = 0; index < 300; index++) {
      const clip = fixture({ recordedAt: index + 1, outcome: index % 2 ? 'send' : 'try' });
      await catalog.stage(clip);
      await catalog.setState(clip.id, 'ready');
      linked.unshift(clip.id);
      db.prepare("INSERT INTO sources(id,link,state) VALUES (?,?,'here')").run(clip.id, `ph://${index}`);
    }
    const [newest, second, third, ...others] = linked;
    db.prepare("UPDATE sources SET copy='kept' WHERE id=?").run(newest);
    db.prepare("UPDATE sources SET state='gone' WHERE id=?").run(second);
    db.prepare('DELETE FROM sources WHERE id=?').run(third);
    const scope = { boardName: project.boardName, climbUuid: project.climbUuid };
    expect(await catalog.linkedIds({})).toEqual(others);
    expect(await catalog.linkedIds({ ...scope, outcome: 'send' })).toEqual(
      others.filter((_, index) => index % 2 === 1),
    );
    expect(await catalog.linkedIds({ ...scope, climbUuid: 'another' })).toEqual([]);
    db.close();
  });

  it('counts no space for a linked video, on the phone or in personal storage', async () => {
    const { db, catalog } = await testCatalog();
    for (const bytes of [linkedBytes, 15_000_000]) {
      const clip = fixture({ bytes });
      await catalog.stage(clip);
      await catalog.setState(clip.id, 'ready');
    }
    db.prepare('UPDATE clips SET synced=revision').run();
    expect(await catalog.usage()).toMatchObject([{ count: 2, localBytes: 15_000_000, cloudBytes: 15_000_000 }]);
    db.close();
  });

  it('lists the videos of every climb together, and only the posted ones when asked', async () => {
    const { db, catalog } = await testCatalog();
    const save = async (recordedAt: number, more: Partial<Attempt>) => {
      const clip = fixture({ recordedAt, ...more });
      await catalog.stage(clip);
      await catalog.setState(clip.id, 'ready');
      return clip.id;
    };
    const oldest = await save(1, { climbUuid: 'one', outcome: 'send', postId: 'post' });
    const middle = await save(2, { climbUuid: 'two', angle: 45 });
    const newest = await save(3, { boardName: 'tension', climbUuid: 'three' });
    const ids = async (query: AttemptQuery) => (await catalog.list(query)).map(({ id }) => id);
    expect(await ids({})).toEqual([newest, middle, oldest]);
    expect(await ids({ limit: 1, offset: 1 })).toEqual([middle]);
    expect(await ids({ hasPost: true })).toEqual([oldest]);
    expect(await ids({ hasPost: true, angle: 45 })).toEqual([]);
    expect(await catalog.extent({})).toEqual({ count: 3, angles: [40, 45] });
    expect(await catalog.extent({ boardName: 'tension', climbUuid: 'nothing' })).toEqual({ count: 0, angles: [] });
    db.close();
  });
  it('rejects invalid association and media data and drops opaque paths', () => {
    const clip = fixture();
    for (const invalid of [
      { tickUuid: 'temp-123' },
      { id: '../secret' },
      { width: -1 },
      { durationMs: Infinity },
      { coverMs: 50000 },
    ]) {
      expect(() => readClip({ ...clip, ...invalid })).toThrow();
    }
    expect(readClip({ ...clip, path: 'private' })).toEqual(clip);
  });
  it('keeps a crop, and the video of one that it cannot read', async () => {
    const { db, catalog } = await testCatalog();
    const clip = fixture();
    await catalog.stage(clip);
    await catalog.setState(clip.id, 'ready');
    const crop = { focusX: 0.25, focusY: 0.5, zoom: 1.5 };
    await catalog.change(clip.id, readClip({ ...clip, crop }), 2);
    expect(await catalog.list(project)).toMatchObject([{ crop }]);
    // An app from before it knows none of this, and writes back what it does know.
    expect(readClip(clip)).toEqual(clip);
    expect('crop' in readClip(clip)).toBe(false);
    expect(readClip({ ...clip, crop: { focusX: 7 } as never })).toEqual(clip);
    db.close();
  });
  it.each([100, 1000, 5000])('pages through a synthetic library of %i videos using an index', async (count) => {
    const { db, catalog } = await testCatalog();
    const insert = db.prepare("INSERT INTO clips(id,payload,revision,state) VALUES(?,?,1,'ready')");
    db.exec('BEGIN');
    for (let index = 0; index < count; index++) {
      const clip = fixture({
        recordedAt: 1_600_000_000_000 + index,
        attemptNumber: index + 1,
        tickUuid: 'tick-' + Math.floor(index / 10),
      });
      insert.run(clip.id, JSON.stringify(clip));
    }
    db.exec('COMMIT');
    const scope = { boardName: project.boardName, climbUuid: project.climbUuid };
    const plan = db
      .prepare('EXPLAIN QUERY PLAN SELECT * FROM clips WHERE board=? AND climb=? ORDER BY filmed DESC,id DESC LIMIT 50')
      .all('kilter', 'climb');
    expect(JSON.stringify(plan)).toContain('USING INDEX project');
    const samples: number[] = [];
    for (let repeat = 0; repeat < 30; repeat++) {
      const start = performance.now();
      const page = await catalog.list({ ...scope, limit: 50 });
      samples.push(performance.now() - start);
      expect(page[0].attemptNumber).toEqual(count);
    }
    const start = performance.now();
    expect((await catalog.usage())[0].count).toBe(count);
    const usage = performance.now() - start;
    expect((await catalog.list({ ...scope, offset: count - 1 }))[0].attemptNumber).toEqual(1);
    samples.sort((left, right) => left - right);
    console.log(JSON.stringify({ count, page50MedianMs: samples[15], page50P95Ms: samples[28], usageMs: usage }));
    db.close();
  });
});
