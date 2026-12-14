// @vitest-environment jsdom
import type { Grade } from '@boardsesh/shared-schema';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const grades = vi.hoisted(() => ({ boards: [] as string[], data: undefined as Grade[] | undefined }));
vi.mock('../../../lib/graphql/hooks', () => ({
  useGrades: (boardName: string) => {
    grades.boards.push(boardName);
    return { data: grades.data };
  },
}));
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ gradeFormat: 'v-grade' }) }));

import { buildGradeRailStops } from '../../../lib/grade-stops';
import { useLogbookGradeScale } from '../use-logbook-grade-scale';

const KILTER_GRADES = [
  { difficultyId: 16, name: '6b/V4' },
  { difficultyId: 18, name: '6c/V5' },
] as Grade[];

beforeEach(() => {
  grades.boards = [];
  grades.data = undefined;
});

describe('useLogbookGradeScale', () => {
  it('reads the one Kilter scale and keeps an empty list stable while it loads', () => {
    const { result, rerender } = renderHook(() => useLogbookGradeScale());
    const loading = result.current;
    rerender();
    expect(grades.boards.every((board) => board === 'kilter')).toBe(true);
    expect(result.current).toBe(loading);
    expect(result.current.grades).toEqual([]);
    expect(result.current.gradeStops).toEqual([]);
  });

  it("builds the rail's stops in the climber's grade format once the scale lands", () => {
    grades.data = KILTER_GRADES;
    const { result, rerender } = renderHook(() => useLogbookGradeScale());
    const loaded = result.current;
    rerender();
    expect(result.current).toBe(loaded);
    expect(result.current.grades).toBe(KILTER_GRADES);
    expect(result.current.gradeStops).toEqual(buildGradeRailStops(KILTER_GRADES, 'v-grade', 'kilter'));
  });
});
