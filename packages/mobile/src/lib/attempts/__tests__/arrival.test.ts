import { describe, expect, it } from 'vitest';
import { arrivalMoment, comingIn, needsImportRow, reviewStatus } from '../arrival';
import type { ImportJob, ImportSlot } from '../import-job-state';
import type { ReviewClip } from '../review';

const nothing = { job: null, count: 0, picked: 0, isOpening: false, isLoaded: true, hasError: false };
const slot = (patch: Partial<ImportSlot> = {}): ImportSlot => ({
  index: 0,
  state: 'waiting',
  fraction: null,
  received: null,
  slow: false,
  ...patch,
});
const importing = (slots: ImportSlot[], patch: Partial<ImportJob> = {}) =>
  ({ phase: 'importing', total: 8, landed: [], repeats: 0, slots, ...patch }) as ImportJob;

describe('what the screen waits for', () => {
  it('opens Photos, counts what was picked, and then reads the logbook', () => {
    const opening = { ...nothing, isOpening: true };
    // The intro may come first, so nothing claims yet that Photos opens.
    expect(arrivalMoment({ ...opening, isLoaded: false })).toEqual({ step: 'starting' });
    expect(arrivalMoment(opening)).toEqual({ step: 'starting' });
    // The picker is up, and nobody knows a number yet.
    expect(arrivalMoment({ ...opening, job: { phase: 'choosing', total: 0 } })).toEqual({ step: 'opening' });
    expect(arrivalMoment({ ...opening, job: { phase: 'choosing', total: 8 } })).toEqual({ step: 'getting', count: 8 });
    // The links are in and their job is gone, while the list still reads them.
    expect(arrivalMoment({ ...opening, picked: 8 })).toEqual({ step: 'getting', count: 8 });
    expect(arrivalMoment({ ...nothing, count: 8 })).toEqual({ step: 'matching', count: 8 });
  });

  it('keeps the number of a copy that lands one by one', () => {
    const job = { phase: 'importing', total: 8 } as const;
    expect(arrivalMoment({ ...nothing, job })).toEqual({ step: 'getting', count: 8 });
    expect(arrivalMoment({ ...nothing, job, count: 1 })).toEqual({ step: 'matching', count: 8 });
  });

  it('never mentions Photos to somebody who comes back to videos that wait here', () => {
    expect(arrivalMoment({ ...nothing, isLoaded: false })).toEqual({ step: 'matching', count: null });
  });

  it('waits for nothing once an import ended or could not start', () => {
    expect(arrivalMoment({ ...nothing, job: { phase: 'done', total: 2 } })).toBeNull();
    expect(arrivalMoment({ ...nothing, hasError: true })).toBeNull();
  });
});

describe('the line over the list', () => {
  const read = (isReady: boolean, missing?: true) => ({ clip: { missing } as ReviewClip, isReady });
  const say = (readings: ReturnType<typeof read>[], patch = {}) =>
    reviewStatus({ readings, isReading: false, ...patch });

  it('says how many can be saved, and that there are others', () => {
    expect(say([read(true), read(true)])).toEqual({ kind: 'all', total: 2 });
    expect(say([read(true), read(false), read(false)])).toEqual({ kind: 'some', ready: 1, total: 3, rest: 2 });
    expect(say([read(false)])).toEqual({ kind: 'nothing' });
  });

  it('leaves out a file that is gone, because no answer makes it ready', () => {
    expect(say([read(true), read(false, true)])).toEqual({ kind: 'all', total: 1 });
    expect(say([read(false, true)])).toEqual({ kind: 'gone', total: 1 });
  });

  it('counts nothing while the logbook is read', () => {
    expect(say([read(true)], { isReading: true })).toEqual({ kind: 'reading' });
  });
});

describe('an import that goes on under the list', () => {
  it('keeps a place for what still has to land, and none for what failed', () => {
    const job = importing([slot({ state: 'loading' }), slot({ index: 1 }), slot({ index: 2, state: 'failed' })]);
    expect(comingIn(job)).toBe(2);
    expect(comingIn({ ...job, phase: 'done' })).toBe(0);
    expect(comingIn({ ...job, phase: 'choosing' })).toBe(0);
    expect(comingIn(null)).toBe(0);
  });

  it('has a row with Stop for as long as copies come in, also those the climber asked for', () => {
    // Limited access, fifty videos outside of it, and then "Copy into Boardsesh": nothing says why, and nothing is slow.
    const chosen = importing(
      Array.from({ length: 50 }, (_, index) => slot({ index })),
      { total: 50 },
    );
    expect(chosen.copies).toBeUndefined();
    expect(needsImportRow(chosen)).toBe(true);
    expect(needsImportRow(importing([slot({ state: 'loading' }), slot({ index: 1, state: 'failed' })]))).toBe(true);
    expect(needsImportRow(importing([], { phase: 'done' }))).toBe(true);
    // Never under the picker, and not for links, which are in at once.
    expect(needsImportRow(importing([], { phase: 'choosing' }))).toBe(false);
    expect(needsImportRow(importing([]))).toBe(false);
  });
});
