import { describe, expect, it } from 'vitest';
import {
  PROFILE_IMPORT_HINT_DISMISSED_LIMIT,
  shouldShowImportHint,
  withImportHintDismissed,
  type ImportHintInput,
} from '../import-hint';

const SHOWN: ImportHintInput = {
  mode: 'self',
  hasImportedTicks: false,
  hasLinkedBoardAccount: false,
  dismissed: false,
};

describe('shouldShowImportHint', () => {
  it('shows on your own profile with nothing imported, nothing linked and not closed', () => {
    expect(shouldShowImportHint(SHOWN)).toBe(true);
  });

  it.each<[string, Partial<ImportHintInput>]>([
    ['someone else’s profile', { mode: 'other' }],
    ['imported ticks', { hasImportedTicks: true }],
    ['the answer still loading', { hasImportedTicks: null }],
    ['a linked board account', { hasLinkedBoardAccount: true }],
    ['linked accounts still loading', { hasLinkedBoardAccount: undefined }],
    ['closed before', { dismissed: true }],
  ])('hides for %s', (_case, change) => {
    expect(shouldShowImportHint({ ...SHOWN, ...change })).toBe(false);
  });

  it('never shows on someone else’s profile, whatever else is true', () => {
    for (const hasImportedTicks of [true, false, null]) {
      for (const hasLinkedBoardAccount of [true, false, undefined]) {
        for (const dismissed of [true, false]) {
          expect(shouldShowImportHint({ mode: 'other', hasImportedTicks, hasLinkedBoardAccount, dismissed })).toBe(
            false,
          );
        }
      }
    }
  });
});

describe('withImportHintDismissed', () => {
  it('adds the account last, once, and keeps only the newest entries', () => {
    expect(withImportHintDismissed(['a', 'b'], 'a')).toEqual(['b', 'a']);
    const full = Array.from({ length: PROFILE_IMPORT_HINT_DISMISSED_LIMIT }, (_, index) => `account-${index}`);
    const next = withImportHintDismissed(full, 'newest');
    expect(next).toHaveLength(PROFILE_IMPORT_HINT_DISMISSED_LIMIT);
    expect(next[0]).toBe('account-1');
    expect(next.at(-1)).toBe('newest');
  });
});
