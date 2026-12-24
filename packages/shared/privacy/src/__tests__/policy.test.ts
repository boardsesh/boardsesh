import { describe, expect, it } from 'vite-plus/test';
import {
  canReadActivity,
  canReadLocation,
  canReadResource,
  normalizeLocationAudience,
  type PrivacyViewer,
} from '../index';

const stranger: PrivacyViewer = { isOwner: false, isApprovedFollower: false };
const follower: PrivacyViewer = { isOwner: false, isApprovedFollower: true };
const owner: PrivacyViewer = { isOwner: true, isApprovedFollower: false };

describe('account activity', () => {
  it('keeps private activity available to its owner and approved followers', () => {
    expect(canReadActivity(true, owner)).toBe(true);
    expect(canReadActivity(true, follower)).toBe(true);
    expect(canReadActivity(true, stranger)).toBe(false);
    expect(canReadActivity(false, stranger)).toBe(true);
  });
});

describe('resource invitations and location', () => {
  const resourceStranger = { ...stranger, hasApprovedGrant: false, hasRevokedGrant: false, inheritFollowers: false };
  it('invitation approval grants access; a pending request does not', () => {
    expect(canReadResource('invite_only', resourceStranger)).toBe(false);
    expect(canReadResource('invite_only', { ...resourceStranger, hasApprovedGrant: true })).toBe(true);
  });
  it('revocation defeats old approval, accepted following and public/unlisted links', () => {
    const revoked = {
      ...resourceStranger,
      isApprovedFollower: true,
      inheritFollowers: true,
      hasApprovedGrant: true,
      hasRevokedGrant: true,
    };
    for (const audience of ['public', 'unlisted', 'followers', 'invite_only'] as const) {
      expect(canReadResource(audience, revoked)).toBe(false);
    }
    expect(canReadResource('only_me', { ...revoked, isOwner: true })).toBe(true);
  });
  it('invited members do not gain access to an only-me resource', () => {
    expect(canReadResource('only_me', { ...resourceStranger, hasApprovedGrant: true })).toBe(false);
  });
  it('follower inheritance is opt-in on an invite-only home board', () => {
    const following = { ...resourceStranger, isApprovedFollower: true };
    expect(canReadResource('invite_only', following)).toBe(false);
    expect(canReadResource('invite_only', { ...following, inheritFollowers: true })).toBe(true);
    expect(canReadResource('followers', following)).toBe(true);
  });
  it('a readable board does not disclose members-only location to strangers', () => {
    const viewer = { ...stranger, hasResourceAccess: true, hasApprovedGrant: false };
    expect(canReadLocation('members', viewer)).toBe(false);
    expect(canReadLocation('members', { ...viewer, hasApprovedGrant: true })).toBe(true);
    expect(canReadLocation('only_me', { ...viewer, hasApprovedGrant: true })).toBe(false);
  });
  it('location never escapes a resource the viewer cannot access', () => {
    expect(canReadLocation('public', { ...follower, hasResourceAccess: false, hasApprovedGrant: true })).toBe(false);
    expect(canReadLocation('only_me', { ...owner, hasResourceAccess: true, hasApprovedGrant: false })).toBe(true);
  });
});

describe('location audience writes', () => {
  it('narrows a followers location to invited people and keeps every other choice', () => {
    expect(normalizeLocationAudience('followers')).toBe('members');
    expect(normalizeLocationAudience('members')).toBe('members');
    expect(normalizeLocationAudience('public')).toBe('public');
    expect(normalizeLocationAudience('only_me')).toBe('only_me');
  });
});
