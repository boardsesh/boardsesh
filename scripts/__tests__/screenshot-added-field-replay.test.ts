// GetPublicProfile recorded before PublicUserProfile.contributionStanding
// (#8409): the current document replays with the standing as null, and every
// other change still misses. The workout headline adapter in the same module
// is covered in screenshot-fixtures.test.ts.
import { describe, expect, it } from 'vitest';
import { GET_PUBLIC_PROFILE } from '../../packages/shared/graphql/src/operations/public-profile';
import {
  normalizeDocument,
  replayCompatibleFixtureResponse,
  type GraphqlFixtureFile,
} from '../lib/screenshot-fixtures';

const STANDING_SELECTION = ' contributionStanding { rung lifetimePoints }';
const current = normalizeDocument(GET_PUBLIC_PROFILE);
const legacy = current.replace(STANDING_SELECTION, '');
const profile = {
  id: 'climber-2',
  displayName: 'Priya',
  avatarUrl: null,
  instagramUrl: null,
  followerCount: 38,
  followingCount: 12,
  isFollowedByMe: false,
};

function fixture(publicProfile: unknown): GraphqlFixtureFile {
  return {
    formatVersion: 1,
    operationName: 'GetPublicProfile',
    documentHash: 'recorded',
    variablesHash: 'variables',
    query: legacy,
    variables: { userId: 'climber-2' },
    response: { data: { publicProfile } },
    status: 200,
    recordedAt: '2026-01-01T00:00:00Z',
    upstream: 'https://example.test',
  };
}

describe('legacy GetPublicProfile replay compatibility (#8409)', () => {
  it('the shared document selects the standing straight after isFollowedByMe', () => {
    expect(current).toContain(`isFollowedByMe${STANDING_SELECTION}`);
    expect(legacy).not.toContain('contributionStanding');
  });

  it('replays the recorded profile with no standing, without mutating the recording', () => {
    const recorded = fixture(profile);
    const bytes = JSON.stringify(recorded);
    expect(replayCompatibleFixtureResponse(current, recorded)).toEqual({
      response: { data: { publicProfile: { ...profile, contributionStanding: null } } },
    });
    expect(JSON.stringify(recorded)).toBe(bytes);
  });

  it('replays a recorded null profile unchanged', () => {
    expect(replayCompatibleFixtureResponse(current, fixture(null))).toEqual({
      response: { data: { publicProfile: null } },
    });
  });

  it('keeps every other document change subject to drift checks', () => {
    const recorded = fixture(profile);
    // The field anywhere but straight after isFollowedByMe.
    expect(
      replayCompatibleFixtureResponse(legacy.replace('avatarUrl', `avatarUrl${STANDING_SELECTION}`), recorded),
    ).toBeNull();
    // Selected twice.
    expect(
      replayCompatibleFixtureResponse(current.replace('avatarUrl', `avatarUrl${STANDING_SELECTION}`), recorded),
    ).toBeNull();
    // A different standing selection.
    expect(replayCompatibleFixtureResponse(current.replace(' lifetimePoints', ''), recorded)).toBeNull();
    // The addition plus another change.
    expect(replayCompatibleFixtureResponse(current.replace(' instagramUrl', ''), recorded)).toBeNull();
  });

  it('refuses a recording that already carries the standing', () => {
    expect(
      replayCompatibleFixtureResponse(
        current,
        fixture({ ...profile, contributionStanding: { rung: 6, lifetimePoints: 1240 } }),
      ),
    ).toBeNull();
    expect(replayCompatibleFixtureResponse(current, fixture('not a profile'))).toBeNull();
  });
});
