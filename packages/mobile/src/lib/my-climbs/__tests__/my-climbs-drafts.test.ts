import { describe, expect, it } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';
import {
  countDraftHolds,
  draftAgeDays,
  draftEditBoard,
  draftRowSubtitle,
  initialMyClimbsSegment,
  isCrossBoardDraft,
  parseMyClimbsSegment,
} from '../my-climbs-drafts';

const kilterRowBoard = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20', angle: 40 };

describe('parseMyClimbsSegment', () => {
  it('reads the two sides and nothing else', () => {
    expect(parseMyClimbsSegment('drafts')).toBe('drafts');
    expect(parseMyClimbsSegment('published')).toBe('published');
    expect(parseMyClimbsSegment('Drafts')).toBeNull();
    expect(parseMyClimbsSegment(['drafts'])).toBeNull();
    expect(parseMyClimbsSegment(undefined)).toBeNull();
  });
});

describe('initialMyClimbsSegment', () => {
  it('lets a link that names a side win', () => {
    expect(initialMyClimbsSegment({ requested: 'drafts', publishedCount: 8 })).toBe('drafts');
    expect(initialMyClimbsSegment({ requested: 'published', publishedCount: 0 })).toBe('published');
  });

  it('opens Drafts for a climber who has published nothing, Published otherwise', () => {
    expect(initialMyClimbsSegment({ requested: null, publishedCount: 0 })).toBe('drafts');
    expect(initialMyClimbsSegment({ requested: null, publishedCount: 3 })).toBe('published');
  });

  it('waits for the count when no side was asked for', () => {
    expect(initialMyClimbsSegment({ requested: null, publishedCount: undefined })).toBeNull();
  });
});

describe('draftAgeDays', () => {
  const now = Date.parse('2026-12-13T12:00:00Z');

  it('counts whole days since the last edit', () => {
    expect(draftAgeDays('2026-12-13T08:00:00Z', now)).toBe(0);
    expect(draftAgeDays('2026-12-10T11:00:00Z', now)).toBe(3);
  });

  it('never goes below zero and reads a missing or broken time as unknown', () => {
    expect(draftAgeDays('2026-12-14T12:00:00Z', now)).toBe(0);
    expect(draftAgeDays(null, now)).toBeNull();
    expect(draftAgeDays('not a date', now)).toBeNull();
  });
});

describe('draftEditBoard', () => {
  it("opens on the climber's saved board for the draft's layout, at the draft's angle", () => {
    const climb = {
      boardType: 'kilter',
      angle: 25,
      renderBoard: { boardName: 'kilter', layoutId: 8, sizeId: 25, setIds: [26, 27], angle: 40 },
    } as unknown as Pick<Climb, 'boardType' | 'angle' | 'renderBoard'>;
    expect(draftEditBoard(climb, kilterRowBoard)).toEqual({
      boardName: 'kilter',
      layoutId: 8,
      sizeId: 25,
      setIds: '26,27',
      angle: 25,
    });
  });

  it('falls back to the row board without a saved board', () => {
    const climb = { boardType: 'kilter', angle: 35, renderBoard: null } as unknown as Pick<
      Climb,
      'boardType' | 'angle' | 'renderBoard'
    >;
    expect(draftEditBoard(climb, kilterRowBoard)).toEqual({ ...kilterRowBoard, angle: 35 });
  });
});

describe('isCrossBoardDraft', () => {
  it('is true on another board type or layout, or with no active board', () => {
    expect(isCrossBoardDraft({ boardType: 'kilter', layoutId: 1 }, { boardType: 'kilter', layoutId: 1 })).toBe(false);
    expect(isCrossBoardDraft({ boardType: 'kilter', layoutId: 8 }, { boardType: 'kilter', layoutId: 1 })).toBe(true);
    expect(isCrossBoardDraft({ boardType: 'tension', layoutId: 1 }, { boardType: 'kilter', layoutId: 1 })).toBe(true);
    expect(isCrossBoardDraft({ boardType: 'kilter', layoutId: 1 }, null)).toBe(true);
  });
});

describe('countDraftHolds', () => {
  it('counts painted holds in a frames string', () => {
    expect(countDraftHolds('p1r12p2r13p3r14')).toBe(3);
    expect(countDraftHolds('')).toBe(0);
    expect(countDraftHolds(null)).toBe(0);
  });
});

describe('draftRowSubtitle', () => {
  it('joins the parts and drops the empty ones', () => {
    expect(draftRowSubtitle({ holds: '15 holds', board: 'Kilter', angle: '40°', edited: '3 days ago' })).toBe(
      '15 holds · Kilter · 40° · 3 days ago',
    );
    expect(draftRowSubtitle({ holds: '', board: 'Kilter', angle: '40°', edited: '' })).toBe('Kilter · 40°');
  });
});
