import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ClimbLaterStore, type ClimbLaterSave } from '../climb-later-store';

const save = (climbUuid: string, minute = 0, boardType = 'kilter'): ClimbLaterSave => ({
  boardType,
  climbUuid,
  angle: 40,
  isMirror: false,
  savedAt: `2026-12-01T10:${String(minute).padStart(2, '0')}:00.000Z`,
});

const CLIMB = { boardType: 'kilter', climbUuid: 'one' };
let store: ClimbLaterStore;
const isSaved = () => store.getSave(CLIMB) !== undefined;
const load = (...saves: ClimbLaterSave[]) => store.replaceAll(saves, store.getWriteStamp());

beforeEach(() => {
  store = new ClimbLaterStore();
  load();
});

describe('taps', () => {
  it('shows a save at once and keeps it when it is written', () => {
    const toggle = store.beginToggle(CLIMB, save('one'));
    expect(isSaved()).toBe(true);
    expect(toggle.settle(true)).toBe(true);
    expect(isSaved()).toBe(true);
  });

  it('puts the climb back, angle and all, when taking it off failed', () => {
    const before = save('one');
    load(before);
    const toggle = store.beginToggle(CLIMB, undefined);
    expect(isSaved()).toBe(false);
    expect(toggle.settle(false)).toBe(false);
    expect(store.getSave(CLIMB)).toBe(before);
  });

  it('ends a quick double tap where it began, whichever write answers first', () => {
    const added = store.beginToggle(CLIMB, save('one'));
    const removed = store.beginToggle(CLIMB, undefined);
    removed.settle(true);
    added.settle(true);
    expect(isSaved()).toBe(false);
  });

  it('ignores an old failure that arrives after a newer tap', () => {
    const first = store.beginToggle(CLIMB, save('one', 1));
    store.beginToggle(CLIMB, undefined).settle(true);
    const third = store.beginToggle(CLIMB, save('one', 3));
    // Not an undo the climber can see, so no error for its button either.
    expect(first.settle(false)).toBe(true);
    expect(store.getSave(CLIMB)?.savedAt).toBe(save('one', 3).savedAt);
    third.settle(true);
    expect(store.getSave(CLIMB)?.savedAt).toBe(save('one', 3).savedAt);
  });

  it('goes back to what was really written when the newest tap failed', () => {
    const added = store.beginToggle(CLIMB, save('one'));
    const removed = store.beginToggle(CLIMB, undefined);
    // The newest fails first: nothing has been written yet, so back to the start.
    expect(removed.settle(false)).toBe(false);
    expect(isSaved()).toBe(false);
    // Then the older save lands, and the climb is on the server after all.
    added.settle(true);
    expect(isSaved()).toBe(true);
  });

  it('counts a write once', () => {
    const first = store.beginToggle(CLIMB, save('one'));
    const second = store.beginToggle(CLIMB, undefined);
    first.settle(true);
    first.settle(true);
    // Still protected: the second write has not settled.
    store.replaceAll([save('one')], store.getWriteStamp());
    expect(isSaved()).toBe(false);
    second.settle(true);
  });
});

describe('a full read', () => {
  it('does not undo a tap made since it began', () => {
    const startedAt = store.getWriteStamp();
    store.beginToggle(CLIMB, save('one')).settle(true);
    store.replaceAll([save('two')], startedAt);
    expect(isSaved()).toBe(true);
    expect(store.getCount()).toBe(2);
  });

  it('does not undo a tap still being written, and wins once a newer read starts', () => {
    load(save('one'));
    const toggle = store.beginToggle(CLIMB, undefined);
    load(save('one'));
    expect(isSaved()).toBe(false);

    const duringWrite = store.getWriteStamp();
    toggle.settle(true);
    store.replaceAll([save('one')], duringWrite);
    expect(isSaved()).toBe(false);

    // Saved again on another phone.
    load(save('one', 5));
    expect(isSaved()).toBe(true);
  });

  it('tells only the rows that changed', () => {
    load(save('one'), save('two'));
    const one = vi.fn();
    const two = vi.fn();
    const all = vi.fn();
    store.subscribeToClimb(CLIMB, one);
    store.subscribeToClimb({ boardType: 'kilter', climbUuid: 'two' }, two);
    store.subscribe(all);

    load({ ...save('one') }, { ...save('two') });
    expect(all).not.toHaveBeenCalled();
    load(save('one'));
    expect(one).not.toHaveBeenCalled();
    expect(two).toHaveBeenCalledOnce();
    expect(all).toHaveBeenCalledOnce();
  });
});

describe('sends', () => {
  const isSent = () => store.getSave(CLIMB)?.isSent ?? false;

  it('mark the climb and leave it in its place, and only that one', () => {
    load(save('one', 1), save('two'));
    const one = vi.fn();
    const two = vi.fn();
    store.subscribeToClimb(CLIMB, one);
    store.subscribeToClimb({ boardType: 'kilter', climbUuid: 'two' }, two);
    store.noteTick(CLIMB, { status: 'send' });

    expect(store.getSaves()).toEqual([{ ...save('one', 1), isSent: true }, save('two')]);
    expect([store.getCount(), store.getSentCount()]).toEqual([2, 1]);
    expect(one).toHaveBeenCalledOnce();
    expect(two).not.toHaveBeenCalled();
    // A second send changes nothing.
    store.noteTick(CLIMB, { status: 'flash' });
    expect(one).toHaveBeenCalledOnce();
  });

  it('are not undone by a read that began before them, and are by one after', () => {
    load(save('one'));
    const startedAt = store.getWriteStamp();
    store.noteTick(CLIMB, { status: 'flash' });
    store.replaceAll([save('one')], startedAt);
    expect(isSent()).toBe(true);
    // The send was deleted.
    load({ ...save('one'), isSent: false });
    expect(isSent()).toBe(false);
  });

  it('leave it unmarked for a try, and do not save a climb that is not on the list', () => {
    load(save('one'));
    store.noteTick(CLIMB, { status: 'attempt' });
    expect(isSent()).toBe(false);
    store.noteTick({ boardType: 'kilter', climbUuid: 'two' }, { status: 'send' });
    expect(store.getCount()).toBe(1);
  });

  it('do not take a waiting tap’s right to put the climb back', () => {
    load(save('one'));
    const removal = store.beginToggle(CLIMB, undefined);
    store.noteTick(CLIMB, { status: 'send' });
    expect(isSaved()).toBe(false);
    removal.settle(false);
    expect(isSaved()).toBe(true);
  });
});

describe('climbs that are gone from the server', () => {
  it('leave at once, their duplicates with them, telling the list once', () => {
    load(save('one'), { ...save('one-old'), canonicalUuid: 'one' }, save('two'), save('three'));
    const listener = vi.fn();
    store.subscribe(listener);
    store.dropClimbs([CLIMB, { boardType: 'kilter', climbUuid: 'three' }]);
    expect(store.getSaves()).toEqual([save('two')]);
    expect(listener).toHaveBeenCalledOnce();
  });

  it('do not come back with a read that began before', () => {
    load(save('one'));
    const startedAt = store.getWriteStamp();
    store.dropClimbs([CLIMB]);
    store.replaceAll([save('one')], startedAt);
    expect(isSaved()).toBe(false);
  });

  it('keep one that is being saved again', () => {
    load(save('one'));
    store.beginToggle(CLIMB, undefined).settle(true);
    store.beginToggle(CLIMB, save('one', 5));
    store.dropClimbs([CLIMB]);
    expect(isSaved()).toBe(true);
  });
});

it('ignores a read that began before the account came or came back', () => {
  const startedAt = store.getWriteStamp();
  store.reset();
  store.replaceAll([save('one')], startedAt);
  expect(store.getStatus()).toBe('loading');
  expect(isSaved()).toBe(false);
});

it('lists climbs saved in the same moment by board and climb, as the server does, whatever came first', () => {
  const saves = [
    save('a', 0, 'tension'),
    save('c'),
    { ...save('z-old'), canonicalUuid: 'b' },
    save('new', 1),
    save('a'),
  ];
  const listed = () => store.getSaves().map(({ boardType, climbUuid }) => `${boardType}:${climbUuid}`);
  const inOrder = ['kilter:new', 'kilter:a', 'kilter:z-old', 'kilter:c', 'tension:a'];
  load(...saves);
  expect(listed()).toEqual(inOrder);
  load(...saves.reverse());
  expect(listed()).toEqual(inOrder);
});

it('gives two duplicates saved in the same moment one order, whichever came first', () => {
  const duplicates = ['one-old', 'one-older'].map((climbUuid) => ({ ...save(climbUuid), canonicalUuid: 'one' }));
  for (const saves of [duplicates, [...duplicates].reverse()]) {
    load(...saves);
    expect(store.getSaves()).toEqual([duplicates[0]]);
  }
});

describe('another account', () => {
  it('starts empty and loading, and an old write cannot settle into it', () => {
    load(save('one'));
    const listener = vi.fn();
    store.subscribeToClimb(CLIMB, listener);
    const toggle = store.beginToggle(CLIMB, undefined);
    listener.mockClear();

    store.reset();
    expect(listener).toHaveBeenCalled();
    expect(store.getStatus()).toBe('loading');
    expect(store.getSaves()).toEqual([]);

    expect(toggle.settle(false)).toBe(true);
    expect(isSaved()).toBe(false);
  });
});

it('tells its rows when the server turns out not to know Climb later, and when it does again', () => {
  const listener = vi.fn();
  store.subscribeToClimb(CLIMB, listener);
  store.markUnsupported();
  store.markUnsupported();
  expect(store.getStatus()).toBe('unsupported');
  expect(listener).toHaveBeenCalledOnce();
  load();
  expect(store.getStatus()).toBe('ready');
  expect(listener).toHaveBeenCalledTimes(2);
});

it('keeps the same climb on two boards apart', () => {
  load(save('one'), save('one', 1, 'tension'));
  store.beginToggle(CLIMB, undefined);
  expect(store.getSave({ boardType: 'tension', climbUuid: 'one' })).toBeDefined();
});

describe('a save of a duplicate', () => {
  const DUPLICATE = { boardType: 'kilter', climbUuid: 'one-old' };
  const duplicateSave = { ...save('one-old', 5), canonicalUuid: 'one' };

  it('reports a newly learned alias even when a pending removal hides the save', () => {
    const removal = store.beginToggle(DUPLICATE, undefined);
    const before = store.getAliasRevision();
    const listener = vi.fn();
    store.subscribe(listener);
    load(duplicateSave);
    expect(store.getSaves()).toEqual([]);
    expect(store.getCanonicalUuid(DUPLICATE)).toBe('one');
    expect(store.getAliasRevision()).not.toBe(before);
    expect(listener).toHaveBeenCalledOnce();

    const learned = store.getAliasRevision();
    removal.settle(true);
    load(save('other'));
    expect(store.getAliasRevision()).toBe(learned);
    store.reset();
    expect(store.getCanonicalUuid(DUPLICATE)).toBeUndefined();
    expect(store.getAliasRevision()).not.toBe(learned);
  });

  it('reads as saved on the row that was tapped and on the climb the server shows', () => {
    load(duplicateSave);
    expect(store.getSave(DUPLICATE)).toBe(duplicateSave);
    expect(store.getSave(CLIMB)).toBe(duplicateSave);
    expect(store.getSave({ ...CLIMB, boardType: 'tension' })).toBeUndefined();
    expect(store.getCount()).toBe(1);
  });

  it.each([
    ['its own row', DUPLICATE],
    ['the climb’s', CLIMB],
  ])('comes off both when removed on %s, and goes back on both when that fails', (_row, tapped) => {
    load(duplicateSave);
    const rows = [DUPLICATE, CLIMB].map((climb) => {
      const listener = vi.fn();
      store.subscribeToClimb(climb, listener);
      return listener;
    });
    const toggle = store.beginToggle(tapped, undefined);
    expect([store.getSave(DUPLICATE), store.getSave(CLIMB)]).toEqual([undefined, undefined]);
    toggle.settle(false);
    expect([store.getSave(DUPLICATE), store.getSave(CLIMB)]).toEqual([duplicateSave, duplicateSave]);
    rows.forEach((listener) => expect(listener).toHaveBeenCalledTimes(2));
  });

  it.each([DUPLICATE, CLIMB])('is marked for a send on $climbUuid', (climb) => {
    load(duplicateSave, save('one'));
    store.noteTick(climb, { status: 'send' });
    expect(store.getSentCount()).toBe(1);
    expect([store.getSave(DUPLICATE)?.isSent, store.getSave(CLIMB)?.isSent]).toEqual([true, true]);
  });

  it('gives one entry when the climb was saved too, the newest save’s', () => {
    load(save('one', 1), duplicateSave);
    expect(store.getSaves()).toEqual([duplicateSave]);
    // Each row still shows its own save.
    expect(store.getSave(CLIMB)?.savedAt).toBe(save('one', 1).savedAt);
  });

  describe.each([
    ['the climb first', save('one', 1), duplicateSave],
    ['the duplicate first', save('one', 9), duplicateSave],
  ])('with the climb saved too, %s', (_order, climbSave, otherSave) => {
    const rows = () => [store.getSave(CLIMB), store.getSave(DUPLICATE)];

    it.each([CLIMB, DUPLICATE])('comes off whole when removed on $climbUuid, and goes back whole', (tapped) => {
      load(climbSave, otherSave);
      const newest = climbSave.savedAt > otherSave.savedAt ? climbSave : otherSave;
      expect(store.getSavesOf(tapped)[0]).toBe(newest);
      expect(store.getSavesOf(tapped)).toHaveLength(2);

      const removal = store.beginToggle(tapped, undefined);
      expect(rows()).toEqual([undefined, undefined]);
      expect(store.getSaves()).toEqual([]);
      expect(removal.settle(false)).toBe(false);
      expect(rows()).toEqual([climbSave, otherSave]);

      store.beginToggle(tapped, undefined).settle(true);
      expect(rows()).toEqual([undefined, undefined]);
    });

    it('stays off when an old removal fails after a newer one', () => {
      load(climbSave, otherSave);
      const first = store.beginToggle(CLIMB, undefined);
      const resaved = store.beginToggle(DUPLICATE, { ...save('one-old', 20) });
      const last = store.beginToggle(DUPLICATE, undefined);
      resaved.settle(true);
      last.settle(true);
      expect(first.settle(false)).toBe(true);
      expect(rows()).toEqual([undefined, undefined]);
    });
  });

  it('is still known by both rows once taken off and saved again', () => {
    load(duplicateSave);
    store.beginToggle(CLIMB, undefined).settle(true);
    const again = save('one', 30);
    store.beginToggle(CLIMB, again).settle(true);
    expect(store.getSave(DUPLICATE)).toBe(again);
  });
});

it('lists the newest first, as one array until something changes', () => {
  load(save('one', 1), save('two', 9), save('three', 5));
  const saves = store.getSaves();
  expect(saves.map(({ climbUuid }) => climbUuid)).toEqual(['two', 'three', 'one']);
  expect(store.getSaves()).toBe(saves);
});

it('answers 5,000 rows with one map read each and wakes only the row that was tapped', () => {
  const saves = Array.from({ length: 5000 }, (_, index) => save(`climb-${index}`, index % 60));
  load(...saves);
  const listeners = saves.map((climb) => {
    const listener = vi.fn();
    store.subscribeToClimb(climb, listener);
    return listener;
  });

  // A scan would have to iterate the map; a lookup never does.
  const iterators = (['entries', 'keys', 'values', 'forEach', Symbol.iterator] as const).map((method) =>
    vi.spyOn(Map.prototype, method as 'entries'),
  );
  const found = saves.every((climb) => store.getSave(climb)?.savedAt === climb.savedAt);
  store.beginToggle(saves[1500], undefined).settle(true);
  const scans = iterators.reduce((total, spy) => total + spy.mock.calls.length, 0);
  iterators.forEach((spy) => spy.mockRestore());

  expect(found).toBe(true);
  expect(scans).toBe(0);
  expect(listeners.filter((listener) => listener.mock.calls.length > 0)).toEqual([listeners[1500]]);
});
