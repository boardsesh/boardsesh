import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { importedTickWindowStarts, importedTickWindows, isAnchorRace } from '../imported-ticks';

const HOUR = 60 * 60 * 1000;
const at = (iso: string) => Date.parse(iso);

void describe('importedTickWindowStarts', () => {
  void it('starts one window per run of climbing, whatever order the import arrived in', () => {
    const evening = at('2026-03-04T18:00:00Z');
    const nextWeek = at('2026-03-11T18:00:00Z');
    assert.deepEqual(importedTickWindowStarts([nextWeek + HOUR, evening + 2 * HOUR, nextWeek, evening, evening]), [
      evening,
      nextWeek,
    ]);
  });

  void it('keeps a session that crosses midnight in one window', () => {
    const lateEvening = at('2026-03-04T22:30:00Z');
    assert.deepEqual(importedTickWindowStarts([lateEvening, lateEvening + 3 * HOUR]), [lateEvening]);
  });

  void it('keeps a long same-day gap in one window, since only a gap across UTC days bounds it', () => {
    const morning = at('2026-03-04T06:00:00Z');
    assert.deepEqual(importedTickWindowStarts([morning, morning + 10 * HOUR]), [morning]);
  });

  void it('splits years of history into one window per climbing day, never one huge read', () => {
    const first = at('2023-01-01T18:00:00Z');
    const days = Array.from({ length: 900 }, (_, day) => first + day * 24 * HOUR);
    assert.equal(importedTickWindowStarts(days).length, 900);
  });

  void it('drops times an importer could not date', () => {
    assert.deepEqual(importedTickWindowStarts([Number.NaN, at('2026-03-04T18:00:00Z')]), [at('2026-03-04T18:00:00Z')]);
  });
});

void describe('importedTickWindows', () => {
  void it('keeps every time of a group, so a time the first call misses can be asked again', () => {
    // A removed climb at 03:00 sits between two written ones that are 14 h and a UTC
    // day apart: one group here, two windows in the database once it is gone.
    const late = at('2026-03-04T20:00:00Z');
    const nextWeek = at('2026-03-11T18:00:00Z');
    assert.deepEqual(importedTickWindows([late + 14 * HOUR, nextWeek, late, late + 7 * HOUR]), [
      [late, late + 7 * HOUR, late + 14 * HOUR],
      [nextWeek],
    ]);
  });
});

void describe('isAnchorRace', () => {
  void it('matches the anchor unique violation, also wrapped in a driver error', () => {
    const race = { code: '23505', constraint_name: 'board_sessions_anchor_tick_idx' };
    assert.equal(isAnchorRace(race), true);
    assert.equal(isAnchorRace(new Error('Failed query', { cause: race })), true);
  });

  void it('treats every other failure as a failure', () => {
    assert.equal(isAnchorRace({ code: '23505', constraint_name: 'boardsesh_ticks_pkey' }), false);
    assert.equal(isAnchorRace({ code: '40001' }), false);
    assert.equal(isAnchorRace(new Error('boom')), false);
  });
});
