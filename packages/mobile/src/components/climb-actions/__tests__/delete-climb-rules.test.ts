import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../lib/graphql/extract-error-message', () => ({ extractGraphqlCode: () => null }));

import { canDeleteClimb } from '../delete-climb-rules';

const owner = 'user-1';

describe('canDeleteClimb', () => {
  it('offers Delete draft on the owner’s never-published draft on any board', () => {
    const draft = { userId: owner, is_draft: true, published_at: null };
    expect(canDeleteClimb({ climb: draft, boardName: 'kilter', currentUserId: owner, wallArchived: false })).toBe(true);
    expect(canDeleteClimb({ climb: draft, boardName: 'spray', currentUserId: owner, wallArchived: true })).toBe(true);
  });

  it('hides it on a climb hidden again after it was public', () => {
    const hiddenAgain = { userId: owner, is_draft: true, published_at: '2026-12-13T09:00:00.000Z' };
    expect(canDeleteClimb({ climb: hiddenAgain, boardName: 'kilter', currentUserId: owner, wallArchived: false })).toBe(
      false,
    );
    expect(canDeleteClimb({ climb: hiddenAgain, boardName: 'spray', currentUserId: owner, wallArchived: false })).toBe(
      false,
    );
  });

  it('never offers it to anybody else', () => {
    const draft = { userId: 'someone-else', is_draft: true, published_at: null };
    expect(canDeleteClimb({ climb: draft, boardName: 'kilter', currentUserId: owner, wallArchived: false })).toBe(
      false,
    );
  });
});
