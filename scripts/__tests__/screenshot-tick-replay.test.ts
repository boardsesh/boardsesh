import { describe, expect, it } from 'vitest';
import { GET_USER_TICKS } from '../../packages/shared/graphql/src/operations/ticks';
import { replayCompatibleFixtureResponse, type GraphqlFixtureFile } from '../lib/screenshot-fixtures';

const query = `query GetUserTicks($userId: ID!, $boardType: String!) {
  userTicks(userId: $userId, boardType: $boardType) {
    climbUuid angle status attemptCount difficulty effectiveDifficulty
    boardseshDifficulty boardseshConfidence climbedAt layoutId
  }
}`;
const tick = {
  climbUuid: 'climb',
  angle: 40,
  status: 'flash',
  attemptCount: 1,
  difficulty: null,
  effectiveDifficulty: 18,
  climbedAt: '2026-01-01T12:00:00Z',
  layoutId: 1,
};
const errors = [{ message: 'Recorded error' }];
function fixture(userTicks: unknown): GraphqlFixtureFile {
  return {
    formatVersion: 1,
    operationName: 'GetUserTicks',
    query,
    variables: { userId: 'climber', boardType: 'kilter' },
    documentHash: 'recorded',
    variablesHash: 'variables',
    status: 200,
    upstream: 'https://example.org',
    recordedAt: tick.climbedAt,
    response: { data: { userTicks }, errors },
  };
}

describe('recorded logbooks', () => {
  it('keeps effective grades, errors and order without editing the recording', () => {
    const rows = [
      { ...tick, boardseshDifficulty: 19, boardseshConfidence: 'high' },
      { ...tick, angle: 30, boardseshDifficulty: null, boardseshConfidence: null },
    ];
    const recorded = fixture(rows);
    const original = structuredClone(recorded);
    expect(replayCompatibleFixtureResponse(GET_USER_TICKS, recorded)).toEqual({
      response: {
        data: {
          userTicks: [
            { ...tick, boardDisplayName: null },
            { ...tick, angle: 30, boardDisplayName: null },
          ],
        },
        errors,
      },
    });
    expect(recorded).toEqual(original);
  });

  it('accepts an empty history and rejects other selection or variable changes', () => {
    const recorded = fixture([]);
    expect(replayCompatibleFixtureResponse(GET_USER_TICKS, recorded)).toEqual({ response: recorded.response });
    expect(replayCompatibleFixtureResponse(GET_USER_TICKS.replace('layoutId', 'layoutId uuid'), recorded)).toBeNull();
    expect(replayCompatibleFixtureResponse(GET_USER_TICKS.replace('difficulty', ''), recorded)).toBeNull();
    expect(replayCompatibleFixtureResponse(GET_USER_TICKS.replace('$userId', '$otherId'), recorded)).toBeNull();
    expect(replayCompatibleFixtureResponse(query, recorded)).toBeNull();
  });

  it('fills only missing names on recordings already without grades', () => {
    const recorded = { ...fixture([tick]), query: GET_USER_TICKS.replace('boardDisplayName', '') };
    expect(replayCompatibleFixtureResponse(GET_USER_TICKS, recorded)).toEqual({
      response: { data: { userTicks: [{ ...tick, boardDisplayName: null }] }, errors },
    });
    const named = fixture([{ ...tick, boardDisplayName: 'Garage' }]);
    expect(replayCompatibleFixtureResponse(GET_USER_TICKS, { ...named, query: recorded.query })).toBeNull();
  });

  it('rejects malformed rows or missing recorded fields', () => {
    for (const rows of [null, [null], [tick], [{ ...tick, boardseshDifficulty: null }]]) {
      expect(replayCompatibleFixtureResponse(GET_USER_TICKS, fixture(rows))).toBeNull();
    }
  });
});
