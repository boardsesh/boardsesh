import { describe, expect, it } from 'vitest';
import { replayCompatibleFixtureResponse, type GraphqlFixtureFile } from '../lib/screenshot-fixtures';

function recording(grouped: boolean, fields = {}) {
  const operationName = grouped ? 'GetUserGroupedAscentsFeed' : 'GetUserAscentsFeed';
  const root = grouped ? 'userGroupedAscentsFeed' : 'userAscentsFeed';
  const list = grouped ? 'groups' : 'items';
  const query = `query ${operationName} { ${root}(userId: $userId, input: $input) { ${list} { isNoMatch } totalCount hasMore } }`;
  const response = {
    data: { [root]: { [list]: [{ isNoMatch: false }], totalCount: 1, hasMore: false, ...fields } },
  };
  const fixture: GraphqlFixtureFile = {
    formatVersion: 1,
    operationName,
    documentHash: '',
    variablesHash: '',
    query,
    variables: {},
    response,
    status: 200,
    recordedAt: '',
    upstream: '',
  };
  const request = query
    .replace('hasMore', 'hasMore requiresSignIn')
    .replace('groups {', 'nextGroupPage { offset groupItemOffset } groups {');
  return { request, fixture, response };
}

describe('owner logbook screenshot pages', () => {
  it('replays the flat page without a sign-in prompt', () => {
    const { request, fixture, response } = recording(false);
    expect(replayCompatibleFixtureResponse(request, fixture)?.response).toEqual({
      data: { userAscentsFeed: { ...response.data.userAscentsFeed, requiresSignIn: false } },
    });
    expect(response.data.userAscentsFeed).not.toHaveProperty('requiresSignIn');
  });

  it('keeps whole groups and composes the older characteristics replay', () => {
    const { request, fixture, response } = recording(true);
    const current = request.replace('isNoMatch', 'isNoMatch characteristics');
    expect(replayCompatibleFixtureResponse(current, fixture)?.response).toEqual({
      data: {
        userGroupedAscentsFeed: {
          ...response.data.userGroupedAscentsFeed,
          groups: [{ isNoMatch: false, characteristics: null }],
          nextGroupPage: null,
          requiresSignIn: false,
        },
      },
    });
    expect(response.data.userGroupedAscentsFeed).not.toHaveProperty('nextGroupPage');
  });

  it('rejects other document changes, duplicate fields and incompatible recordings', () => {
    const { request, fixture } = recording(true);
    for (const invalid of [
      request.replace('groupItemOffset', 'cursor'),
      request.replace('hasMore', 'hasMore requiresSignIn'),
      request.replace('isNoMatch', 'isNoMatch anotherField'),
    ]) {
      expect(replayCompatibleFixtureResponse(invalid, fixture)).toBeNull();
    }
    for (const fields of [{ nextGroupPage: null }, { requiresSignIn: true }, { groups: null }]) {
      expect(replayCompatibleFixtureResponse(request, recording(true, fields).fixture)).toBeNull();
    }
  });
});
