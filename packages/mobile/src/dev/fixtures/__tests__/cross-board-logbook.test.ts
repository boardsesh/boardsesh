import { buildLogbookListRows, describeLogbookDay } from '@boardsesh/logbook';
import { getLayoutDisplayName } from '@boardsesh/profile-stats';
import { describe, expect, it } from 'vitest';
import { buildCrossBoardLogbook, CROSS_BOARD_NOW } from '../cross-board-logbook';

describe('cross-board Logbook story', () => {
  const ticks = buildCrossBoardLogbook();
  const rows = buildLogbookListRows(ticks, { hasMore: false });

  it('keeps three complete days in the real list, with a second board near the top', () => {
    const days = rows.filter((row) => row.type === 'divider');
    expect(days.map((day) => describeLogbookDay(day.dayStartMs, CROSS_BOARD_NOW).kind)).toEqual([
      'today',
      'yesterday',
      'thisYear',
    ]);
    expect(days.map((day) => day.stats?.climbCount)).toEqual([2, 3, 3]);
    expect(days.map((day) => day.wallLabel)).toEqual([
      getLayoutDisplayName('kilter', 8),
      'MoonBoard 2024',
      'Tension 2 Spray',
    ]);
    expect(rows.filter((row) => row.type === 'entry')).toHaveLength(ticks.length);
    expect(days.every((day) => day.stats?.topDifficultyName)).toBe(true);
    expect(ticks.every((tick, index) => index === 0 || tick.climbedAt < ticks[index - 1].climbedAt)).toBe(true);
  });

  it('uses graded climbs from each layout without a hard-coded English note', () => {
    for (const tick of ticks) {
      expect(tick.climbName.trim()).not.toBe('');
      expect(tick.difficulty).not.toBeNull();
      expect(tick.renderBoard?.layoutId).toBe(tick.layoutId);
      expect(tick.comment).toBe('');
    }
  });
});
