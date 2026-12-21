import { describe, expect, it } from 'vitest';
import type { CompTap, CompTapRecord } from '../comp-score-outbox';
import { judgePadModel, padBase, padCategoryUuid } from '../comp-judge-pad-model';
import { CATEGORY_UUID, ServerLog, ladder, makeTap, rungId, snapshotOf } from './comp-live-test-snapshot';

function counted(tap: CompTap, seq: number): CompTapRecord {
  return { ...tap, outcome: 'counted', seq, reason: null };
}

describe('judgePadModel', () => {
  it('names who is up now and next, with their lives and goes', () => {
    const log = new ServerLog();
    log.add('fall', 'sam', rungId(1));
    const snapshot = snapshotOf(ladder(1), log.events);
    const model = judgePadModel({ snapshot, category: snapshot.categories[0], waiting: [], history: [] });
    expect(model?.categoryName).toBe('Open');
    expect(model?.climb).toEqual({ rungUuid: rungId(1), position: 1, name: 'Climb r1', gradeLabel: 'V3' });
    expect(model?.upNow).toMatchObject({ entrantUuid: 'mia', name: 'Mia', livesLeft: 3, lives: 3, goes: 0 });
    expect(model?.upNext.map((entrant) => entrant.entrantUuid)).toEqual(snapshot.categories[0].upNext);
    expect(model?.canScore).toBe(true);
  });

  it('can not score on a break, or with nothing on the wall', () => {
    const paused = snapshotOf(ladder(1), [], 'paused');
    expect(
      judgePadModel({ snapshot: paused, category: paused.categories[0], waiting: [], history: [] })?.canScore,
    ).toBe(false);
    const idle = snapshotOf(ladder(null), [], 'ready');
    const model = judgePadModel({ snapshot: idle, category: idle.categories[0], waiting: [], history: [] });
    expect(model?.climb).toBeNull();
    expect(model?.canScore).toBe(false);
  });

  it('lists this phone’s taps newest first, an undone go as undone, voids left out', () => {
    const snapshot = snapshotOf(ladder(1), []);
    const fall = makeTap('fall', 'sam', rungId(1));
    const top = makeTap('top', 'mia', rungId(1));
    const undo = makeTap('void', null, null, fall.id);
    const model = judgePadModel({
      snapshot,
      category: snapshot.categories[0],
      waiting: [undo],
      history: [counted(fall, 1), counted(top, 2)],
    });
    expect(model?.taps.map((row) => [row.id, row.state, row.canUndo])).toEqual([
      [top.id, 'counted', true],
      [fall.id, 'undone', false],
    ]);
    expect(model?.taps[0]).toMatchObject({ kind: 'top', name: 'Mia', runningOrder: 2, climbPosition: 1 });
  });

  it('keeps a tap the fold expects to be refused as waiting, with no Undo, until the server answers', () => {
    const snapshot = snapshotOf(ladder(1), []);
    const late = makeTap('top', 'ana', rungId(1));
    const model = judgePadModel({
      snapshot,
      category: snapshot.categories[0],
      waiting: [late],
      history: [],
      refusedTapIds: [late.id],
    });
    expect(model?.taps).toEqual([expect.objectContaining({ id: late.id, state: 'waiting', canUndo: false })]);
  });

  it('keeps the server’s reason on a refused tap and drops a discarded one’s Undo', () => {
    const snapshot = snapshotOf(ladder(1), []);
    const refused = makeTap('fall', 'tom', rungId(1));
    const discarded = makeTap('fall', 'sam', rungId(1));
    const model = judgePadModel({
      snapshot,
      category: snapshot.categories[0],
      waiting: [],
      history: [
        { ...refused, outcome: 'refused', seq: null, reason: 'entrant_out' },
        { ...discarded, outcome: 'discarded', seq: null, reason: null },
      ],
    });
    expect(model?.taps.map((row) => [row.state, row.reason, row.canUndo])).toEqual([
      ['discarded', null, false],
      ['refused', 'entrant_out', false],
    ]);
  });
  it('offers no Undo once the category no longer takes one', () => {
    const fall = makeTap('fall', 'sam', rungId(1));
    for (const status of ['ready', 'published'] as const) {
      const snapshot = snapshotOf(ladder(1), [], status);
      const model = judgePadModel({
        snapshot,
        category: snapshot.categories[0],
        waiting: [],
        history: [counted(fall, 1)],
      });
      expect(model?.taps[0].canUndo).toBe(false);
    }
    const finished = snapshotOf(ladder(1), [], 'finished');
    const model = judgePadModel({
      snapshot: finished,
      category: finished.categories[0],
      waiting: [],
      history: [counted(fall, 1)],
    });
    expect(model?.taps[0].canUndo).toBe(true);
  });
});

describe('padBase', () => {
  const log = new ServerLog();
  log.add('fall', 'sam', rungId(1));
  const pinned = snapshotOf(ladder(1), [], 'live', 3);
  const sameClimb = snapshotOf(ladder(1), log.events, 'live', 3);

  it('folds onto the pin while the category is on the same climb', () => {
    expect(padBase(pinned, sameClimb, CATEGORY_UUID)).toBe(pinned);
  });

  it('shows the newest snapshot once the comp moved on: next climb or a break', () => {
    const nextClimb = snapshotOf(ladder(2), log.events, 'live', 4);
    expect(padBase(pinned, nextClimb, CATEGORY_UUID)).toBe(nextClimb);
    const onBreak = snapshotOf(ladder(1), log.events, 'paused', 4);
    expect(padBase(pinned, onBreak, CATEGORY_UUID)).toBe(onBreak);
  });

  it('shows the newest snapshot with no pin', () => {
    expect(padBase(null, sameClimb, CATEGORY_UUID)).toBe(sameClimb);
  });
});

describe('padCategoryUuid', () => {
  const base = snapshotOf(ladder(1), []);
  const categories = [
    { ...base.categories[0], categoryUuid: 'open', status: 'finished' as const },
    { ...base.categories[0], categoryUuid: 'youth', status: 'ready' as const },
    { ...base.categories[0], categoryUuid: 'masters', status: 'ready' as const },
  ];

  it('follows the running category', () => {
    expect(padCategoryUuid({ liveCategoryUuid: 'masters', categories })).toBe('masters');
  });

  it('otherwise opens on the next to start, then the last one', () => {
    expect(padCategoryUuid({ liveCategoryUuid: null, categories })).toBe('youth');
    const allDone = categories.map((category) => ({ ...category, status: 'published' as const }));
    expect(padCategoryUuid({ liveCategoryUuid: null, categories: allDone })).toBe('masters');
    expect(padCategoryUuid({ liveCategoryUuid: null, categories: [] })).toBeNull();
  });
});
