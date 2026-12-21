import { describe, expect, it } from 'vitest';
import type { MyCompEntry } from '@boardsesh/graphql/operations';
import { STORY_COMP_LIVE, STORY_MY_ENTRY } from '../../../dev/fixtures/comp-live';
import { claimFailure, joinFailure, leaveFailure } from '../comp-entry-errors';

/** The shape graphql-request throws: the code sits on the first error's extensions. */
function graphqlError(code: string) {
  return { response: { errors: [{ message: 'refused', extensions: { code } }] } };
}

const OPEN = STORY_MY_ENTRY.categoryUuid;
const comp = STORY_COMP_LIVE.comp;
const unclaimedEntrant = comp.categories[0].entrants[1].uuid;

describe('joinFailure', () => {
  const context = (myEntries: MyCompEntry[] = []) => ({ categoryUuid: OPEN, myEntries });

  it.each([
    ['NOT_FOUND', 'not_found'],
    ['UNAUTHENTICATED', 'signed_out'],
    ['FEATURE_DISABLED', 'unavailable'],
    ['SERVICE_UNAVAILABLE', 'unavailable'],
    ['BAD_USER_INPUT', 'invalid_name'],
    ['RATE_LIMITED', 'unknown'],
  ] as const)('%s reads %s', (code, failure) => {
    expect(joinFailure(graphqlError(code), context())).toBe(failure);
  });

  it('splits CONFLICT into already entered and closed', () => {
    expect(joinFailure(graphqlError('CONFLICT'), context([STORY_MY_ENTRY]))).toBe('already_entered');
    expect(joinFailure(graphqlError('CONFLICT'), context())).toBe('closed');
  });

  it('reads a code lifted onto the error itself, and treats no answer as unknown', () => {
    expect(joinFailure({ extensions: { code: 'NOT_FOUND' } }, context())).toBe('not_found');
    expect(joinFailure(new TypeError('Network request failed'), context())).toBe('unknown');
  });
});

describe('leaveFailure', () => {
  it('reads CONFLICT as a category that already started', () => {
    expect(leaveFailure(graphqlError('CONFLICT'))).toBe('closed');
    expect(leaveFailure(graphqlError('UNAUTHENTICATED'))).toBe('signed_out');
    expect(leaveFailure(new Error('offline'))).toBe('unknown');
  });
});

describe('claimFailure', () => {
  const known = { entrantUuid: unclaimedEntrant, comp, myEntries: [] as MyCompEntry[] };

  it('reads a refused code as expired', () => {
    expect(claimFailure(graphqlError('BAD_USER_INPUT'), known)).toBe('expired');
  });

  it('tells already claimed from already entered when the link names the comp', () => {
    expect(claimFailure(graphqlError('CONFLICT'), known)).toBe('already_claimed');
    expect(claimFailure(graphqlError('CONFLICT'), { ...known, myEntries: [STORY_MY_ENTRY] })).toBe('already_entered');
  });

  it('falls back to the combined copy when it cannot place the entry', () => {
    expect(claimFailure(graphqlError('CONFLICT'), { ...known, comp: null })).toBe('taken');
    expect(claimFailure(graphqlError('CONFLICT'), { ...known, myEntries: null })).toBe('taken');
    expect(claimFailure(graphqlError('CONFLICT'), { ...known, entrantUuid: null })).toBe('taken');
    expect(claimFailure(graphqlError('CONFLICT'), { ...known, entrantUuid: 'someone-else' })).toBe('taken');
  });

  it('maps the shared codes', () => {
    expect(claimFailure(graphqlError('NOT_FOUND'), known)).toBe('not_found');
    expect(claimFailure(graphqlError('SERVICE_UNAVAILABLE'), known)).toBe('unavailable');
    expect(claimFailure(graphqlError('UNAUTHENTICATED'), known)).toBe('signed_out');
    expect(claimFailure(new Error('offline'), known)).toBe('unknown');
  });
});
