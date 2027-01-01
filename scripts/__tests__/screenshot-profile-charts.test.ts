import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { GET_PROFILE_CHARTS } from '../../packages/shared/graphql/src/operations/profile-summary';
import { GET_USER_TICKS } from '../../packages/shared/graphql/src/operations/tick-pages';
import { BOARD_TYPES } from '../../packages/shared/profile-stats/src/layouts';
import {
  formatScreenshotBackendLine,
  parseScreenshotBackendLogLine,
  graphqlFixtureKey,
  type GraphqlFixtureFile,
} from '../lib/screenshot-fixtures';
import { replayProfileCharts } from '../lib/screenshot-profile-charts';

const sha256Hex = (text: string) => createHash('sha256').update(text).digest('hex');
const frozenNow = '2026-02-01T08:00:00Z';
const userId = 'owner';
const charts = { timeframe: 'all', gradeFormat: 'v-grade', comparisonMode: 'trailing' };
const input = { period: 'allTime', boardType: null, timeZone: 'UTC', charts };
const flash = {
  climbUuid: 'recorded-climb',
  angle: 35,
  climbedAt: '2026-02-01T01:00:00Z',
  layoutId: 1,
  status: 'flash',
  difficulty: null,
  effectiveDifficulty: 18,
  attemptCount: 1,
  boardDisplayName: null,
};
const send = {
  ...flash,
  climbUuid: 'second-climb',
  status: 'send',
  layoutId: 9,
  difficulty: 23,
  effectiveDifficulty: null,
  climbedAt: '2026-01-31T11:00:00Z',
};

function evidence() {
  const files = new Map<string, GraphqlFixtureFile>();
  const rows: Record<string, unknown[]> = { kilter: [flash], tension: [send] };
  const graphql = BOARD_TYPES.map((boardType) => {
    const variables = { userId, boardType };
    const key = graphqlFixtureKey({ operationName: 'GetUserTicks', query: GET_USER_TICKS, variables }, sha256Hex);
    files.set(boardType, {
      ...key,
      query: GET_USER_TICKS,
      variables,
      formatVersion: 1,
      status: 200,
      upstream: 'https://example.invalid',
      recordedAt: frozenNow,
      response: { data: { userTicks: rows[boardType] ?? [] } },
    });
    return { ...key, file: boardType };
  });
  const manifest = { accountUserId: userId, frozenNow, graphql };
  const read = (file: string) => files.get(file)!;
  const replay = (variables: unknown = { userId, input }, query = GET_PROFILE_CHARTS) =>
    replayProfileCharts(query, variables, manifest, read, sha256Hex);
  return { manifest, read, replay };
}

describe('Progress replay from recorded owner logbooks', () => {
  it('distinguishes derived charts from exact fixture hits in capture logs', () => {
    const entry = { event: 'derived', operationName: 'GetProfileCharts', hash12: '123456789abc' } as const;
    const line = formatScreenshotBackendLine(entry);
    expect(line).toContain('DERIVED graphql');
    expect(parseScreenshotBackendLogLine(line)).toEqual(entry);
  });

  it('returns selected aggregates across boards, preserving consensus grades and logged overrides', () => {
    const { replay } = evidence();
    const result = replay();
    const summary = result?.data.profileSummary.charts;
    expect(summary?.activityCount).toBe(2);
    expect(summary?.hardestSend).toEqual({ difficulty: 23, label: expect.any(String) });
    expect(summary?.hardestFlash).toEqual({ difficulty: 18, label: expect.any(String) });
    expect(JSON.stringify(result)).not.toMatch(/climbUuid|recorded-climb|second-climb|climbedAt|userTicks/);
    const justKilter = replay({ userId, input: { ...input, boardType: 'kilter' } });
    expect(justKilter?.data.profileSummary.charts.activityCount).toBe(1);
    expect(justKilter?.data.profileSummary.charts.hardestSend?.difficulty).toBe(18);
  });

  it('uses the frozen clock and the requested calendar for day boundaries', () => {
    const { replay } = evidence();
    const today = { ...input, charts: { ...charts, timeframe: 'today' } };
    expect(replay({ userId, input: today })?.data.profileSummary.charts.activityCount).toBe(1);
    const west = { ...today, timeZone: 'America/Los_Angeles' };
    expect(replay({ userId, input: west })?.data.profileSummary.charts.activityCount).toBe(0);
  });

  it('misses on account, document, scope or time changes that cannot be reconstructed', () => {
    const { manifest, replay } = evidence();
    expect(replay({ userId: 'other', input })).toBeNull();
    expect(replay(undefined, GET_PROFILE_CHARTS.replace('activityCount', 'extraField'))).toBeNull();
    expect(replay({ userId, input: { ...input, boardType: 'unknown' } })).toBeNull();
    expect(replay({ userId, input: { ...input, timeZone: 'invalid/zone' } })).toBeNull();
    expect(replay({ userId, input: { ...input, charts: { ...charts, angle: 40 } } })).toBeNull();
    manifest.frozenNow = 'invalid';
    expect(replay()).toBeNull();
  });

  it('requires exactly one intact result per board, even for a board with no ticks', () => {
    const { manifest, replay, read } = evidence();
    const missing = manifest.graphql.findIndex((entry) => entry.file === 'spray');
    const [empty] = manifest.graphql.splice(missing, 1);
    expect(replay()).toBeNull();
    manifest.graphql.push(empty, empty);
    expect(replay()).toBeNull();
    manifest.graphql.pop();
    read('spray').variables = { userId: 'another-owner', boardType: 'spray' };
    expect(replay()).toBeNull();
  });

  it('rejects partial results, malformed rows and unrecognized source selections', () => {
    const { replay, read } = evidence();
    const fixture = read('kilter');
    fixture.response = { data: { userTicks: [flash] }, errors: [{ message: 'partial' }] };
    expect(replay()).toBeNull();
    fixture.response = { data: { userTicks: [{ ...flash, status: null }] } };
    expect(replay()).toBeNull();
    fixture.response = { data: { userTicks: [flash] } };
    fixture.query = GET_USER_TICKS.replace('layoutId', 'extraField');
    expect(replay()).toBeNull();
  });
});
