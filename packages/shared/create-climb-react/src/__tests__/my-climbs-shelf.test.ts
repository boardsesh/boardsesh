import { describe, expect, it } from 'vitest';
import { MY_CLIMBS_SHELF_LIMIT, deriveMyClimbsShelf, type MyClimbsShelfInput } from '../my-climbs-shelf';

type AccountDraft = { uuid: string };
type PhoneDraft = { boardKey: string };

function account(count: number, prefix = 'draft'): AccountDraft[] {
  return Array.from({ length: count }, (_unused, index) => ({ uuid: `${prefix}-${index + 1}` }));
}

function shelf(overrides: Partial<MyClimbsShelfInput<AccountDraft, PhoneDraft>> = {}) {
  return deriveMyClimbsShelf<AccountDraft, PhoneDraft>({
    signedIn: true,
    accountDrafts: [],
    accountTotal: 0,
    phoneDrafts: [],
    currentClimbUuids: [],
    currentSlotKey: null,
    blockedReason: null,
    ...overrides,
  });
}

describe('deriveMyClimbsShelf', () => {
  it('hides the row when signed out', () => {
    const result = shelf({ signedIn: false, accountDrafts: account(3), accountTotal: 3 });
    expect(result.visible).toBe(false);
    expect(result.entries).toEqual([]);
  });

  it('counts every draft in the account, not just the first page', () => {
    const result = shelf({ accountDrafts: account(20), accountTotal: 42 });
    expect(result.visible).toBe(true);
    expect(result.draftCount).toBe(42);
  });

  it('reads plain "My climbs" with no drafts, or while the count is unknown', () => {
    expect(shelf().draftCount).toBeNull();
    expect(shelf({ accountDrafts: undefined, accountTotal: undefined }).draftCount).toBeNull();
  });

  it(`lists the ${MY_CLIMBS_SHELF_LIMIT} most recent drafts, in the order the account gave them`, () => {
    const result = shelf({ accountDrafts: account(8), accountTotal: 8 });
    expect(result.entries.map((entry) => entry.key)).toEqual([
      'account:draft-1',
      'account:draft-2',
      'account:draft-3',
      'account:draft-4',
      'account:draft-5',
    ]);
    expect(result.body).toEqual({ kind: 'rows' });
  });

  it('leaves out the draft open in the editor, from the rows and the count', () => {
    const result = shelf({
      accountDrafts: account(6),
      accountTotal: 6,
      currentClimbUuids: ['draft-1', undefined, null],
    });
    expect(result.entries.map((entry) => entry.key)).not.toContain('account:draft-1');
    expect(result.entries).toHaveLength(5);
    expect(result.draftCount).toBe(5);
  });

  it('reads "My climbs" when the only draft is the one being edited', () => {
    const result = shelf({ accountDrafts: account(1), accountTotal: 1, currentClimbUuids: ['draft-1'] });
    expect(result.draftCount).toBeNull();
    expect(result.body).toEqual({ kind: 'empty' });
  });

  it("puts this phone's working copies first and counts them, skipping the slot being edited", () => {
    const result = shelf({
      accountDrafts: account(2),
      accountTotal: 2,
      phoneDrafts: [{ boardKey: 'kilter:1:10:1,2:25' }, { boardKey: 'kilter:1:10:1,2:40' }],
      currentSlotKey: 'kilter:1:10:1,2:40',
    });
    expect(result.entries.map((entry) => entry.key)).toEqual([
      'phone:kilter:1:10:1,2:25',
      'account:draft-1',
      'account:draft-2',
    ]);
    expect(result.draftCount).toBe(3);
  });

  it('shows a spinner line until the first answer', () => {
    expect(shelf({ accountDrafts: undefined, accountTotal: undefined }).body).toEqual({ kind: 'loading' });
  });

  it('says why when the drafts cannot be read and nothing is cached', () => {
    const result = shelf({ accountDrafts: undefined, accountTotal: undefined, blockedReason: 'offline' });
    expect(result.body).toEqual({ kind: 'blocked', reason: 'offline' });
  });

  it('keeps showing cached drafts while offline', () => {
    const result = shelf({ accountDrafts: account(2), accountTotal: 2, blockedReason: 'offline' });
    expect(result.body).toEqual({ kind: 'rows' });
    expect(result.entries).toHaveLength(2);
  });

  it("lists this phone's copies, then says why, when the account can't be reached", () => {
    const result = shelf({
      accountDrafts: undefined,
      accountTotal: undefined,
      phoneDrafts: [{ boardKey: 'kilter:1:10:1,2:25' }],
      blockedReason: 'backend_unreachable',
    });
    expect(result.entries.map((entry) => entry.key)).toEqual(['phone:kilter:1:10:1,2:25']);
    expect(result.body).toEqual({ kind: 'blocked', reason: 'backend_unreachable' });
    // A count of this phone's copies alone would read as the whole of My climbs.
    expect(result.draftCount).toBeNull();
  });

  it("keeps the spinner under this phone's copies until the account answers", () => {
    const result = shelf({
      accountDrafts: undefined,
      accountTotal: undefined,
      phoneDrafts: [{ boardKey: 'kilter:1:10:1,2:25' }],
    });
    expect(result.entries).toHaveLength(1);
    expect(result.body).toEqual({ kind: 'loading' });
    expect(result.draftCount).toBeNull();
  });
});
