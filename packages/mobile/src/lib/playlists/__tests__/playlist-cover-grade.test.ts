import { describe, expect, it, vi } from 'vitest';
import { whiteContrast } from '@boardsesh/playlist-covers';

vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ gradeFormat: 'v-grade' }) }));

import { playlistCoverGrade, playlistCoverGradeProps } from '../playlist-cover-grade';

// Kilter difficulty 16 is V3 (6A), 22 is V6 (7A), 23 is V7 (7A+), 24 is V8.
describe('playlistCoverGradeProps', () => {
  const summary = { p10Difficulty: 16, p90Difficulty: 24, gradedClimbCount: 12 };

  it('passes the band, the board and an angle the list carries', () => {
    expect(playlistCoverGradeProps('kilter', summary, 40)).toEqual({
      coverBoardType: 'kilter',
      coverGradeLow: 16,
      coverGradeHigh: 24,
      coverAngle: 40,
    });
    expect(playlistCoverGradeProps('kilter', summary)).not.toHaveProperty('coverAngle');
  });

  it('passes nothing without graded climbs, so the card keeps its colour cover', () => {
    expect(playlistCoverGradeProps('kilter', null)).toEqual({});
    expect(playlistCoverGradeProps('kilter', { ...summary, gradedClimbCount: 0 })).toEqual({});
    expect(playlistCoverGradeProps(null, summary)).toEqual({});
  });
});

describe('playlistCoverGrade', () => {
  it('reads the band in the climber’s grade format under the brand and angle', () => {
    const grade = playlistCoverGrade(
      { coverBoardType: 'kilter', coverGradeLow: 16, coverGradeHigh: 24, coverAngle: 40 },
      'v-grade',
    );
    expect(grade).toMatchObject({ kicker: 'KILTER 40°', low: 'V3', high: 'V8' });
    expect(grade?.range).toEqual({ line: 'V3–V8', stacked: ['V3', 'V8'] });
  });

  it('prints the brand alone without an angle', () => {
    const grade = playlistCoverGrade({ coverBoardType: 'tension', coverGradeLow: 16, coverGradeHigh: 24 }, 'v-grade');
    expect(grade?.kicker).toBe('TENSION');
  });

  it('draws V grades for "Both": two joined labels are too long for a cover', () => {
    const grade = playlistCoverGrade({ coverBoardType: 'kilter', coverGradeLow: 16, coverGradeHigh: 24 }, 'both');
    expect(grade?.range.line).toBe('V3–V8');
  });

  it('spaces the dash when an end carries a plus', () => {
    const grade = playlistCoverGrade({ coverBoardType: 'kilter', coverGradeLow: 22, coverGradeHigh: 23 }, 'font');
    expect(grade?.range.stacked?.[1]).toMatch(/\+$/);
    expect(grade?.range.line).toMatch(/^7A\s–\s7A\+$/u);
  });

  it('runs one grade light to dark in its own colour, and keeps white type readable', () => {
    const grade = playlistCoverGrade({ coverBoardType: 'kilter', coverGradeLow: 18, coverGradeHigh: 18 }, 'v-grade');
    expect(grade?.range).toEqual({ line: 'V4', stacked: null });
    const [from, to] = grade?.stops ?? ['', ''];
    expect(from).not.toBe(to);
    expect(whiteContrast(from)).toBeGreaterThanOrEqual(4.5);
    expect(whiteContrast(to)).toBeGreaterThanOrEqual(4.5);
  });

  it('is null without a board or a grade', () => {
    expect(playlistCoverGrade({ coverGradeLow: 16, coverGradeHigh: 24 }, 'v-grade')).toBeNull();
    expect(playlistCoverGrade({ coverBoardType: 'kilter', coverGradeLow: 16 }, 'v-grade')).toBeNull();
  });
});
