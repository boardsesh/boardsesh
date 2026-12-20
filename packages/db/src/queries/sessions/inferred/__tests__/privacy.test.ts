import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { intersectInferredPrivacy, type InferredPrivacy } from '../privacy';

function policy(
  audience: InferredPrivacy['audience'],
  grants: [string, 'approved' | 'revoked'][] = [],
  inheritFollowers = false,
): InferredPrivacy {
  return { audience, grants: new Map(grants), inheritFollowers };
}

describe('inferred session privacy intersections', () => {
  it('clones a split source policy including its grants and follower inheritance', () => {
    const original = policy(
      'invite_only',
      [
        ['friend', 'approved'],
        ['removed', 'revoked'],
      ],
      true,
    );
    assert.deepEqual(intersectInferredPrivacy([original]), original);
  });
  it('keeps an unlisted half of a merge off the listings', () => {
    assert.equal(intersectInferredPrivacy([policy('public'), policy('unlisted')]).audience, 'unlisted');
    assert.equal(intersectInferredPrivacy([policy('unlisted'), policy('followers')]).audience, 'invite_only');
  });
  it('never widens an owner-only source when merging into public activity', () => {
    assert.equal(intersectInferredPrivacy([policy('public'), policy('only_me')]).audience, 'only_me');
  });
  it('keeps only common explicit grants and unions revocations', () => {
    const merged = intersectInferredPrivacy([
      policy('invite_only', [
        ['friend', 'approved'],
        ['one-side', 'approved'],
        ['removed', 'approved'],
      ]),
      policy('invite_only', [
        ['friend', 'approved'],
        ['removed', 'revoked'],
      ]),
    ]);
    assert.equal(merged.audience, 'invite_only');
    assert.deepEqual(
      [...merged.grants],
      [
        ['friend', 'approved'],
        ['removed', 'revoked'],
      ],
    );
  });
  it('retains dynamic follower access without converting it into permanent grants', () => {
    const merged = intersectInferredPrivacy([
      policy('followers'),
      policy('invite_only', [['one-side', 'approved']], true),
    ]);
    assert.equal(merged.audience, 'followers');
    assert.equal(merged.grants.size, 0);
  });
});
