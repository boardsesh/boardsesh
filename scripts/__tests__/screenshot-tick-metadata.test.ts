import { describe, expect, it } from 'vitest';
import { replayCompatibleFixtureResponse, type GraphqlFixtureFile } from '../lib/screenshot-fixtures';

function fixture(operationName: string, grouped = false): GraphqlFixtureFile {
  const selection = grouped
    ? 'groups { isNoMatch items { uuid isNoMatch hasBetaVideo } }'
    : 'items { uuid isNoMatch characteristics hasBetaVideo }';
  const items = [
    { uuid: 'ascent-one', isNoMatch: false, hasBetaVideo: true },
    { uuid: 'ascent-two', isNoMatch: false, hasBetaVideo: false },
  ];
  return {
    formatVersion: 1,
    operationName,
    documentHash: 'recorded-document',
    variablesHash: 'recorded-variables',
    query: `query ${operationName} { feed { ${selection} } }`,
    variables: {},
    response: {
      data: {
        feed: grouped
          ? { groups: [{ isNoMatch: false, items }] }
          : { items: items.map((item) => ({ ...item, characteristics: null })) },
      },
    },
    status: 200,
    recordedAt: '2026-01-01T00:00:00Z',
    upstream: 'https://example.test',
  };
}

function currentQuery(recorded: GraphqlFixtureFile): string {
  const query = recorded.query.replaceAll('hasBetaVideo', 'hasBetaVideo hasTickBetaVideo');
  return recorded.operationName === 'GetUserGroupedAscentsFeed'
    ? query.replaceAll('isNoMatch', 'isNoMatch characteristics')
    : query;
}

describe('recorded per-ascent beta availability', () => {
  it.each(['GetUserAscentsFeed', 'GetUserGroupedAscentsFeed'])(
    '%s preserves original responses and answers nullable unknown for both climb-wide badge values',
    (operationName) => {
      const grouped = operationName === 'GetUserGroupedAscentsFeed';
      const recorded = fixture(operationName, grouped);
      const originalBytes = JSON.stringify(recorded);
      const replayed = replayCompatibleFixtureResponse(currentQuery(recorded), recorded);
      const expectedItems = [
        { uuid: 'ascent-one', isNoMatch: false, characteristics: null, hasBetaVideo: true, hasTickBetaVideo: null },
        { uuid: 'ascent-two', isNoMatch: false, characteristics: null, hasBetaVideo: false, hasTickBetaVideo: null },
      ];
      expect(replayed).toEqual({
        response: {
          data: {
            feed: grouped
              ? { groups: [{ isNoMatch: false, characteristics: null, items: expectedItems }] }
              : { items: expectedItems },
          },
        },
      });
      expect(JSON.stringify(recorded)).toBe(originalBytes);
    },
  );

  it('rejects other selections, aliases, and duplicate field additions', () => {
    const recorded = fixture('GetUserAscentsFeed');
    const current = currentQuery(recorded);
    for (const changed of [
      current.replace('uuid ', 'uuid comment '),
      current.replace('hasBetaVideo hasTickBetaVideo', 'hasTickBetaVideo hasBetaVideo'),
      current.replace('hasTickBetaVideo', 'occupied: hasTickBetaVideo'),
      current.replace('hasTickBetaVideo', 'hasTickBetaVideo hasTickBetaVideo'),
      recorded.query,
    ]) {
      expect(replayCompatibleFixtureResponse(changed, recorded)).toBeNull();
    }
  });

  it.each([true, false, null])(
    'rejects recordings that already carry per-ascent availability (%s)',
    (hasTickBetaVideo) => {
      const recorded = fixture('GetUserAscentsFeed');
      recorded.response = { data: { feed: { items: [{ hasBetaVideo: true, hasTickBetaVideo }] } } };
      expect(replayCompatibleFixtureResponse(currentQuery(recorded), recorded)).toBeNull();
    },
  );

  it('does not extend other operations or accept malformed responses', () => {
    const wrongOperation = fixture('GetActivityFeed');
    expect(replayCompatibleFixtureResponse(currentQuery(wrongOperation), wrongOperation)).toBeNull();
    const malformed = fixture('GetUserAscentsFeed');
    malformed.response = { errors: [] };
    expect(replayCompatibleFixtureResponse(currentQuery(malformed), malformed)).toBeNull();
  });

  it('requires every tick level to select the new metadata', () => {
    const recorded = fixture('GetUserGroupedAscentsFeed', true);
    recorded.query = recorded.query.replace('items {', 'highlights { uuid isNoMatch hasBetaVideo } items {');
    const partial = currentQuery(recorded).replace('hasBetaVideo hasTickBetaVideo', 'hasBetaVideo');
    expect(replayCompatibleFixtureResponse(partial, recorded)).toBeNull();
  });
});
