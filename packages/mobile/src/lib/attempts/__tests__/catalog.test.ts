import { describe, expect, it } from 'vitest';
import { fixture, project, testCatalog } from './fixtures';
import { readClip } from '../types';

describe('Private video index', () => {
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
    expect(await catalog.list({ ...scope, angle: 40, from: before + 3, until: before + 5 })).toHaveLength(2);
    expect((await catalog.list({ ...scope, onlySends: true }))[0]).toMatchObject({ attemptNumber: 10, isMirror: true });
    expect(await catalog.angles(scope)).toEqual([35, 40]);
    expect(await catalog.usage()).toMatchObject([{ count: 10, localBytes: 150000000, cloudBytes: 0, sends: 1 }]);
    expect(await catalog.list({ ...scope, boardName: 'tension' })).toHaveLength(0);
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
