import { GET_PROFILE_CHARTS } from '../../packages/shared/graphql/src/operations/profile-summary';
import { GET_USER_TICKS } from '../../packages/shared/graphql/src/operations/tick-pages';
import { BOARD_TYPES } from '../../packages/shared/profile-stats/src/layouts';
import { buildProgressCharts } from '../../packages/shared/profile-stats/src/progress-charts';
import {
  graphqlFixtureKey,
  normalizeDocument,
  replayCompatibleFixtureResponse,
  type GraphqlFixtureFile,
  type ScreenshotFixtureManifest,
} from './screenshot-fixtures';

export const PROFILE_CHARTS_OPERATION = 'GetProfileCharts';
type ChartRow = Parameters<typeof buildProgressCharts>[0][number];
type ChartScope = Parameters<typeof buildProgressCharts>[1];
type ChartEvidence = Pick<ScreenshotFixtureManifest, 'accountUserId' | 'frozenNow' | 'graphql'>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function oneOf<T extends string>(value: unknown, choices: readonly T[]): value is T {
  return choices.some((choice) => choice === value);
}

/** Only the scope sent by useYouProfileData. Never silently ignore a new filter. */
function chartScope(variables: unknown, userId: string): ChartScope | null {
  if (!userId || !isRecord(variables) || variables.userId !== userId || Object.keys(variables).length !== 2) {
    return null;
  }
  const { input } = variables;
  if (!isRecord(input) || input.period !== 'allTime' || Object.keys(input).length !== 4) {
    return null;
  }
  const { boardType, timeZone, charts } = input;
  if (
    (boardType !== null && !oneOf(boardType, BOARD_TYPES)) ||
    typeof timeZone !== 'string' ||
    !isRecord(charts) ||
    Object.keys(charts).length !== 3
  ) {
    return null;
  }
  const { timeframe, comparisonMode, gradeFormat } = charts;
  if (
    !oneOf(timeframe, ['all', 'lastYear', 'lastMonth', 'lastWeek', 'today']) ||
    !oneOf(comparisonMode, ['trailing', 'yearOverYear']) ||
    !oneOf(gradeFormat, ['v-grade', 'font', 'both'])
  ) {
    return null;
  }
  try {
    new Intl.DateTimeFormat('en', { timeZone });
  } catch {
    return null;
  }
  return { boardType, timeZone, charts: { timeframe, comparisonMode, gradeFormat } };
}

function isNullableNumber(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isFinite(value));
}

function recordedChartRow(boardType: string, tick: unknown): ChartRow | null {
  if (!isRecord(tick)) {
    return null;
  }
  const {
    climbUuid,
    angle,
    climbedAt,
    layoutId,
    status,
    difficulty,
    attemptCount,
    effectiveDifficulty,
    boardDisplayName,
  } = tick;
  if (
    typeof climbUuid !== 'string' ||
    !climbUuid ||
    typeof climbedAt !== 'string' ||
    !Number.isFinite(Date.parse(climbedAt)) ||
    typeof angle !== 'number' ||
    !Number.isFinite(angle) ||
    typeof attemptCount !== 'number' ||
    !Number.isInteger(attemptCount) ||
    !oneOf(status, ['flash', 'send', 'attempt']) ||
    !isNullableNumber(difficulty) ||
    !isNullableNumber(effectiveDifficulty) ||
    !isNullableNumber(layoutId) ||
    (boardDisplayName !== null && typeof boardDisplayName !== 'string')
  ) {
    return null;
  }
  return {
    boardDisplayName,
    loggedDifficulty: difficulty,
    fact: {
      boardType,
      climbUuid,
      angle,
      climbedAt,
      status,
      attemptCount,
      layoutId,
      difficulty: effectiveDifficulty ?? difficulty,
      // GetUserTicks supplied instants only. Keep the original chart's calendar behavior.
      dayPrecision: false,
      reportingDate: null,
    },
  };
}

/**
 * Progress used to fetch one owner logbook per board. Rebuild the same view at
 * the fixture's frozen instant, only when every board has intact local evidence.
 * No raw tick, including its climb identifier, belongs in the replay response.
 */
export function replayProfileCharts(
  query: string,
  variables: unknown,
  manifest: ChartEvidence,
  readFixture: (file: string) => GraphqlFixtureFile,
  sha256Hex: (text: string) => string,
) {
  const scope = chartScope(variables, manifest.accountUserId);
  const frozen = Date.parse(manifest.frozenNow);
  if (!scope || !Number.isFinite(frozen) || normalizeDocument(query) !== normalizeDocument(GET_PROFILE_CHARTS)) {
    return null;
  }
  const rows: ChartRow[] = [];
  for (const boardType of BOARD_TYPES) {
    const requested = graphqlFixtureKey(
      {
        operationName: 'GetUserTicks',
        query: GET_USER_TICKS,
        variables: { userId: manifest.accountUserId, boardType },
      },
      sha256Hex,
    );
    const entries = manifest.graphql.filter(
      (entry) => entry.operationName === requested.operationName && entry.variablesHash === requested.variablesHash,
    );
    if (entries.length !== 1) {
      return null;
    }
    const [entry] = entries;
    const fixture = readFixture(entry.file);
    const recorded = graphqlFixtureKey(fixture, sha256Hex);
    if (
      fixture.status !== 200 ||
      fixture.operationName !== entry.operationName ||
      recorded.variablesHash !== entry.variablesHash ||
      fixture.variablesHash !== entry.variablesHash ||
      recorded.documentHash !== entry.documentHash ||
      fixture.documentHash !== entry.documentHash
    ) {
      return null;
    }
    const response =
      requested.documentHash === recorded.documentHash
        ? fixture.response
        : replayCompatibleFixtureResponse(GET_USER_TICKS, fixture)?.response;
    if (
      !isRecord(response) ||
      'errors' in response ||
      !isRecord(response.data) ||
      !Array.isArray(response.data.userTicks)
    ) {
      return null;
    }
    for (const tick of response.data.userTicks) {
      const row = recordedChartRow(boardType, tick);
      if (!row) {
        return null;
      }
      rows.push(row);
    }
  }
  const { hardestSend, hardestFlash, ...aggregate } = buildProgressCharts(rows, scope, frozen);
  const charts = {
    ...aggregate,
    hardestSend: hardestSend && { label: hardestSend.label, difficulty: hardestSend.difficulty },
    hardestFlash: hardestFlash && { label: hardestFlash.label, difficulty: hardestFlash.difficulty },
  };
  return { data: { profileSummary: { charts } } };
}
