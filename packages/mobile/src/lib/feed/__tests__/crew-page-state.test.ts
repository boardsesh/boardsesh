import { describe, expect, it } from 'vitest';
import { createFeedPageGate, requiresCrewPageTap } from '../crew-page-state';

describe('Crew pagination', () => {
  it('requires an explicit tap only for an empty page that still has a cursor', () => {
    expect(requiresCrewPageTap({ items: [], hasMore: true })).toBe(true);
    expect(requiresCrewPageTap({ items: [], hasMore: false })).toBe(false);
    expect(requiresCrewPageTap({ items: ['climb'], hasMore: true })).toBe(false);
    expect(requiresCrewPageTap(undefined)).toBe(false);
  });
  it('claims one page request at a time', () => {
    const gate = createFeedPageGate();
    expect(gate.claim()).toBe(true);
    expect(gate.claim()).toBe(false);
    gate.release();
    expect(gate.claim()).toBe(true);
  });
});
