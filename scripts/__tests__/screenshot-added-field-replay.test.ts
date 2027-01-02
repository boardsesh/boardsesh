// GetPublicProfile recorded before PublicUserProfile.contributionStanding
// (#8409): the current document replays with the standing as null, and every
// other change still misses. The workout headline adapter in the same module
// is covered in screenshot-fixtures.test.ts.
import { describe, expect, it } from 'vitest';
import {
  GET_CREW_FEED,
  GET_SESSION_DETAIL,
  GET_SESSION_PAGE,
} from '../../packages/shared/graphql/src/operations/activity-feed';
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

describe('GetCrewFeed recorded before the videos on a session card (#9611)', () => {
  const asked = normalizeDocument(GET_CREW_FEED);
  const videos = ' videos { ...ClimbVideoFields largePosterUrl } videoCount';
  const recordedQuery = asked.replace(videos, '').replace(/ fragment ClimbVideoFields on ClimbVideo .*$/, '');
  const climb = { __typename: 'CrewClimbItem', id: 'climb:1', climb: { id: '1' } };
  const session = { __typename: 'CrewSessionItem', id: 'session:1', session: { sessionId: '1' } };
  const recording = (items: unknown): GraphqlFixtureFile => ({
    ...fixture(null),
    operationName: 'GetCrewFeed',
    query: recordedQuery,
    response: { data: { crewFeed: { items, cursor: null, hasMore: false } } },
  });

  it('replays the cards without videos and leaves the climbs alone', () => {
    expect(recordedQuery).not.toContain('ClimbVideo');
    const withoutVideos = { ...session, session: { sessionId: '1', videos: [], videoCount: 0 } };
    expect(replayCompatibleFixtureResponse(asked, recording([session, climb]))).toEqual({
      response: { data: { crewFeed: { items: [withoutVideos, climb], cursor: null, hasMore: false } } },
    });
  });

  it('misses on any other change, and on a recording that has the videos', () => {
    const recorded = recording([session]);
    for (const other of [
      asked.replace(' occurredAt', ''),
      asked.replace(' videoCount', ''),
      asked.replace(videos, videos + videos),
      asked + ' fragment Another on ClimbVideo { id }',
    ]) {
      expect(replayCompatibleFixtureResponse(other, recorded)).toBeNull();
    }
    const withVideos = { ...session, session: { sessionId: '1', videos: [], videoCount: 0 } };
    expect(replayCompatibleFixtureResponse(asked, recording([withVideos]))).toBeNull();
    expect(replayCompatibleFixtureResponse(asked, recording('nothing'))).toBeNull();
  });
});

describe('GetSessionDetail recorded before the videos of its page', () => {
  const page = normalizeDocument(GET_SESSION_PAGE);
  const withoutArtwork = page.replace('artworkScope ', '');
  const recordedQuery = normalizeDocument(GET_SESSION_DETAIL);
  const session = { sessionId: 'session-1', ticks: [{ uuid: 'tick-1', isNoMatch: false, characteristics: null }] };
  const recording = (sessionDetail: unknown, query = recordedQuery) => ({
    ...fixture(null),
    operationName: 'GetSessionDetail',
    query,
    response: { data: { sessionDetail } },
  });

  it('replays the page without a gym or videos, with and without the share sheet', () => {
    const onPage = { ...session, gymName: null, videos: [] };
    expect(replayCompatibleFixtureResponse(withoutArtwork, recording(session))).toEqual({
      response: { data: { sessionDetail: onPage } },
    });
    expect(replayCompatibleFixtureResponse(page, recording(session))).toEqual({
      response: { data: { sessionDetail: { ...onPage, artworkScope: null } } },
    });
    expect(replayCompatibleFixtureResponse(page, recording(null))).toEqual({
      response: { data: { sessionDetail: null } },
    });
  });

  it('also replays one from before the characteristics of a climb', () => {
    const query = recordedQuery.replaceAll('isNoMatch characteristics', 'isNoMatch');
    expect(query).not.toBe(recordedQuery);
    const old = { sessionId: 'session-1', ticks: [{ uuid: 'tick-1', isNoMatch: false }] };
    expect(replayCompatibleFixtureResponse(page, recording(old, query))).toEqual({
      response: { data: { sessionDetail: { ...session, artworkScope: null, gymName: null, videos: [] } } },
    });
  });

  it('misses on any other change, and on a recording that has the videos', () => {
    expect(replayCompatibleFixtureResponse(page.replace('totalSends ', ''), recording(session))).toBeNull();
    expect(replayCompatibleFixtureResponse(page.replace('gymName ', ''), recording(session))).toBeNull();
    expect(replayCompatibleFixtureResponse(`${page} fragment More on User { id }`, recording(session))).toBeNull();
    expect(replayCompatibleFixtureResponse(page, recording({ ...session, videos: [] }))).toBeNull();
  });
});
