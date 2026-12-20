import { describe, expect, it, vi } from 'vitest';
import { whiteContrast } from '@boardsesh/playlist-covers';
import { getBoulderGradesForBoard } from '@boardsesh/board-constants/boulder-grade-mapping';
import { SUPPORTED_BOARDS } from '@boardsesh/shared-schema';

vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ gradeFormat: 'v-grade' }) }));

import {
  BOARDSESH_RECOMMENDATIONS_USER_ID,
  playlistCoverAngle,
  playlistCoverGrade,
  playlistCoverGradeProps,
} from '../playlist-cover-grade';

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

  it('keeps white type readable on every ground any board and format can produce, and never cuts a V grade', () => {
    for (const board of SUPPORTED_BOARDS) {
      const ids = getBoulderGradesForBoard(board).map((grade) => grade.difficulty_id);
      // An id off the board's scale stands in for a missing or unknown difficulty.
      const ends = [...ids, -1];
      for (const format of ['v-grade', 'font', 'both'] as const) {
        for (const low of ends) {
          for (const high of ends) {
            if (low > high && high !== -1) {
              continue;
            }
            const grade = playlistCoverGrade(
              { coverBoardType: board, coverGradeLow: low, coverGradeHigh: high },
              format,
            );
            const label = `${board} ${format} ${low}-${high}`;
            if (low === -1 && high === -1) {
              expect(grade, label).toBeNull();
              continue;
            }
            expect(grade, label).not.toBeNull();
            for (const stop of grade?.stops ?? []) {
              expect(whiteContrast(stop), label).toBeGreaterThanOrEqual(4.5);
            }
            for (const text of [grade?.low ?? '', grade?.high ?? '', ...(grade?.range.stacked ?? [])]) {
              expect(text, label).not.toMatch(/V(?!\d)/);
            }
          }
        }
      }
    }
  });
});

describe('playlistCoverAngle', () => {
  const summary = { p10Difficulty: 16, p90Difficulty: 24, gradedClimbCount: 12 };
  /** The kicker a Discover card (creatorId) and the playlist screen (creator.userId) print for one list. */
  function kickers(list: { name: string; creatorId: string }) {
    const card = playlistCoverGrade(
      playlistCoverGradeProps('kilter', summary, playlistCoverAngle(list.name, list.creatorId)),
      'v-grade',
    );
    const page = { name: list.name, creator: { userId: list.creatorId } };
    const screen = playlistCoverGrade(
      playlistCoverGradeProps('kilter', summary, playlistCoverAngle(page.name, page.creator.userId)),
      'v-grade',
    );
    return [card?.kicker, screen?.kicker];
  }

  it('prints the angle of a list Boardsesh built, the same on its card and its screen', () => {
    const list = {
      name: 'Crowd Favorites · Kilter Original 12 x 12 @ 40°',
      creatorId: BOARDSESH_RECOMMENDATIONS_USER_ID,
    };
    expect(kickers(list)).toEqual(['KILTER 40°', 'KILTER 40°']);
  });

  it('prints the brand alone for a climber’s list, whatever its name ends with', () => {
    const list = { name: 'Board night @ 45°', creatorId: 'climber-1' };
    expect(kickers(list)).toEqual(['KILTER', 'KILTER']);
    expect(playlistCoverAngle(list.name, null)).toBeNull();
  });
});
