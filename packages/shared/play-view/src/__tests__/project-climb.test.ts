import { describe, it, expect } from 'vitest';
import { climbStatsKnown, formatProjectGrade, isProjectClimb } from '../grade-display';

describe('isProjectClimb (#5971)', () => {
  it('keeps the project label on a Spraywall until a send, even after a grade', () => {
    const graded = { boardName: 'spray', gradeLabel: 'V6', ascensionistCount: 0 };
    expect(isProjectClimb(graded)).toBe(true);
    expect(formatProjectGrade('Project', graded.gradeLabel)).toBe('Project · V6');
    expect(formatProjectGrade('Project', '')).toBe('Project');
    expect(isProjectClimb({ ...graded, ascensionistCount: 1 })).toBe(false);
    expect(isProjectClimb({ ...graded, ascensionistCount: 1, gradeLabel: '' })).toBe(true);
    expect(isProjectClimb({ ...graded, ascensionistCount: undefined })).toBe(false);
    expect(isProjectClimb({ ...graded, isDraft: true })).toBe(false);
    expect(isProjectClimb({ ...graded, boardName: 'kilter' })).toBe(false);
  });

  it('distinguishes a missing MoonBoard grade from a problem with no sends (#9447)', () => {
    const ungraded = { boardName: 'moonboard', gradeLabel: '' };
    expect(isProjectClimb({ ...ungraded, ascensionistCount: 2 })).toBe(false);
    expect(isProjectClimb({ ...ungraded, gradeLabel: null, ascensionistCount: 1 })).toBe(false);
    expect(isProjectClimb({ ...ungraded, ascensionistCount: 0 })).toBe(true);
    expect(isProjectClimb(ungraded)).toBe(true);
    expect(isProjectClimb({ ...ungraded, statsKnown: false })).toBe(false);
  });

  it('is a published climb with no grade to show', () => {
    expect(isProjectClimb({ gradeLabel: '' })).toBe(true);
    expect(isProjectClimb({ gradeLabel: null })).toBe(true);
    expect(isProjectClimb({ gradeLabel: undefined, isDraft: false })).toBe(true);
    expect(isProjectClimb({ gradeLabel: '   ' })).toBe(true);
  });

  it('is not a climb with a grade to show', () => {
    expect(isProjectClimb({ gradeLabel: 'V4' })).toBe(false);
    expect(isProjectClimb({ gradeLabel: '6b/V4' })).toBe(false);
    // A Boardsesh estimate still counts as a grade.
    expect(isProjectClimb({ gradeLabel: '≈V3' })).toBe(false);
  });

  it('is never a draft, which has its own chip', () => {
    expect(isProjectClimb({ gradeLabel: '', isDraft: true })).toBe(false);
  });

  it('is not a climb whose stats the surface does not have yet', () => {
    expect(isProjectClimb({ gradeLabel: '', statsKnown: false })).toBe(false);
  });
});

describe('climbStatsKnown', () => {
  it('knows a spray climb always, and any other climb by its stats angle', () => {
    expect(climbStatsKnown('spray', null)).toBe(true);
    expect(climbStatsKnown('kilter', 40)).toBe(true);
    expect(climbStatsKnown('kilter', null)).toBe(false);
    expect(climbStatsKnown('tension', undefined)).toBe(false);
  });
});
