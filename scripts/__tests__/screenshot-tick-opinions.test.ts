import { expect, it } from 'vite-plus/test';
import { replayCompatibleFixtureResponse, type GraphqlFixtureFile } from '../lib/screenshot-fixtures';

const query = 'query GetTicks { ticks { uuid quality effectiveQuality difficulty } }';
const selection =
  'currentOpinion { boardType climbUuid angle quality difficulty ratingUpdatedAt difficultyUpdatedAt updatedAt }';
const current = query.replace('quality effectiveQuality', `quality ${selection} effectiveQuality`);

function recording(ticks: unknown): GraphqlFixtureFile {
  return {
    formatVersion: 1,
    operationName: 'GetTicks',
    query,
    variables: {},
    response: { data: { ticks } },
    documentHash: 'recorded',
    variablesHash: 'variables',
    recordedAt: '2026-12-01T00:00:00Z',
    status: 200,
    upstream: 'https://example.com',
  };
}

it('replays legacy tick snapshots without inventing current opinions', () => {
  const tick = { uuid: 'old', quality: 3, difficulty: 17 };
  const source = recording([tick]);
  expect(replayCompatibleFixtureResponse(current, source)).toEqual({
    response: { data: { ticks: [{ ...tick, currentOpinion: null }] } },
  });
  expect(tick).not.toHaveProperty('currentOpinion');
  expect(replayCompatibleFixtureResponse(current, recording([]))).toEqual({ response: { data: { ticks: [] } } });
});

it('keeps other document drift, malformed snapshots and existing decisions visible', () => {
  expect(replayCompatibleFixtureResponse(current.replace('uuid', 'uuid comment'), recording([]))).toBeNull();
  expect(
    replayCompatibleFixtureResponse(current.replace(selection, `${selection} ${selection}`), recording([])),
  ).toBeNull();
  expect(replayCompatibleFixtureResponse(query.replace('ticks', `${selection} ticks`), recording([]))).toBeNull();
  expect(
    replayCompatibleFixtureResponse(current.replace('quality currentOpinion', 'qualitycurrentOpinion'), recording([])),
  ).toBeNull();
  expect(replayCompatibleFixtureResponse(current, recording([null]))).toBeNull();
  expect(replayCompatibleFixtureResponse(current, recording([{ currentOpinion: null }]))).toBeNull();
});

it.each([
  ['SearchClimbs', 'searchClimbs'],
  ['GetPlaylistClimbs', 'playlistClimbs'],
  ['GetSmartPlaylist', 'smartPlaylist'],
])('replays %s with no invented personal grade and preserves other selections', (operationName, root) => {
  const search = operationName === 'SearchClimbs';
  const legacy = `query ${operationName} { ${root} { climbs { uuid angle ${search ? 'statsAngle ' : ''}ascensionist_count difficulty quality_average } } }`;
  const request = legacy
    .replace('difficulty quality_average', 'difficulty myDifficulty quality_average')
    .replace('angle ascensionist_count', 'angle statsAngle ascensionist_count');
  const row = {
    uuid: 'climb',
    angle: 40,
    ...(search ? { statsAngle: 30 } : {}),
    ascensionist_count: 0,
    difficulty: 'V6',
    quality_average: '3',
  };
  const fixture = { ...recording([]), operationName, query: legacy, response: { data: { [root]: { climbs: [row] } } } };
  expect(replayCompatibleFixtureResponse(request, fixture)).toEqual({
    response: { data: { [root]: { climbs: [{ ...row, myDifficulty: null, statsAngle: search ? 30 : null }] } } },
  });
  expect(row).not.toHaveProperty('myDifficulty');
  expect(replayCompatibleFixtureResponse(request.replace('uuid', 'uuid frames'), fixture)).toBeNull();
  expect(
    replayCompatibleFixtureResponse(request.replace('myDifficulty', 'myDifficulty myDifficulty'), fixture),
  ).toBeNull();
});
