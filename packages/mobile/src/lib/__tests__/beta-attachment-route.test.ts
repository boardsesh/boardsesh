import { describe, expect, it } from 'vitest';
import { betaClimbTarget, betaPublication } from '../beta-attachment-route';

describe('beta attachment route', () => {
  it('scopes a pasted video to the exact climb and opening angle', () => {
    expect(
      betaClimbTarget({ boardType: 'kilter', climbUuid: 'climb-1', climbName: 'My climb', layoutId: '8', angle: '40' }),
    ).toMatchObject({ boardType: 'kilter', climbUuid: 'climb-1', climbName: 'My climb', layoutId: 8, angle: 40 });
  });

  it('leaves native shares unscoped and rejects malformed scope metadata', () => {
    expect(betaClimbTarget({ link: 'https://instagram.com/reel/test' })).toBeNull();
    expect(betaClimbTarget({ boardType: 'unknown', climbUuid: 'climb-1', angle: '40' })).toBeNull();
    expect(betaClimbTarget({ boardType: 'kilter', climbUuid: 'climb-1', angle: '' })).toBeNull();
  });

  it('retains the original publication revision across the picker handoff', () => {
    expect(betaPublication({ audience: 'only_me', privacyRevision: '7' })).toEqual({
      audience: 'only_me',
      privacyRevision: 7,
    });
    expect(betaPublication({ audience: 'everyone', privacyRevision: '7' })).toBeUndefined();
    expect(betaPublication({ audience: 'public', privacyRevision: '-1' })).toBeUndefined();
  });
});
