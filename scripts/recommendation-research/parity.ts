/** Compare the offline Python baseline with the actual production read SQL. */
import { constants } from 'node:fs';
import { mkdir, open, readFile, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { getSizeFullnessTiers } from '../../packages/board-constants/src/size-comparison';
import { COHORTS, COHORT_VARIANTS, cohortTarget } from '../../packages/db/src/jobs/cohort-playlists';
import {
  buildRecommendationCountSql,
  buildRecommendationRefsSql,
} from '../../packages/db/src/queries/recommendations/recommendation-query';
import type { RecommendationQueryParams } from '../../packages/db/src/queries/recommendations/types';

type ExpectedBaseline = { cohort: string; variant: string; ids: string[]; candidateCount: number };
type ExpectedArtifact = { snapshotAt: string; baseline: ExpectedBaseline[] };
type CompiledQuery = { sql: string; params: unknown[] };
type Dialect = { sqlToQuery(query: ReturnType<typeof buildRecommendationRefsSql>): CompiledQuery };

// Resolve the same installed Drizzle version as the production database package.
const requireDatabasePackage = createRequire(new URL('../../packages/db/package.json', import.meta.url));
const { PgDialect } = requireDatabasePackage('drizzle-orm/pg-core') as { PgDialect: new () => Dialect };

function record(input: unknown): input is Record<string, unknown> {
  return typeof input === 'object' && input !== null && !Array.isArray(input);
}

export function parseExpectedArtifact(input: unknown): ExpectedArtifact {
  if (
    !record(input) ||
    typeof input.snapshotAt !== 'string' ||
    !Number.isFinite(Date.parse(input.snapshotAt)) ||
    !Array.isArray(input.baseline)
  ) {
    throw new Error('Expected a baseline artifact with snapshotAt and baseline rows');
  }
  const keys = new Set<string>();
  const baseline = input.baseline.map((entry: unknown): ExpectedBaseline => {
    if (
      !record(entry) ||
      typeof entry.cohort !== 'string' ||
      typeof entry.variant !== 'string' ||
      !Array.isArray(entry.ids) ||
      !entry.ids.every((identifier: unknown) => typeof identifier === 'string') ||
      typeof entry.candidateCount !== 'number' ||
      !Number.isSafeInteger(entry.candidateCount) ||
      entry.candidateCount < 0 ||
      entry.ids.length !== Math.min(50, entry.candidateCount) ||
      new Set(entry.ids).size !== entry.ids.length
    ) {
      throw new Error('Invalid expected baseline row');
    }
    const key = `${entry.cohort}:${entry.variant}`;
    if (keys.has(key)) {
      throw new Error('Duplicate expected cohort/variant');
    }
    keys.add(key);
    return {
      cohort: entry.cohort,
      variant: entry.variant,
      ids: entry.ids as string[],
      candidateCount: entry.candidateCount,
    };
  });
  return { snapshotAt: input.snapshotAt, baseline };
}

export function compareRankings(actual: readonly string[], expected: readonly string[]) {
  const mismatchedPositions = Array.from({ length: Math.max(actual.length, expected.length) }, (_, index) => index)
    .filter((index) => actual[index] !== expected[index])
    .map((index) => index + 1);
  const actualSet = new Set(actual);
  const expectedSet = new Set(expected);
  return {
    exactOrderMatch: mismatchedPositions.length === 0,
    sameMembers: actualSet.size === expectedSet.size && expected.every((identifier) => actualSet.has(identifier)),
    sharedCount: expected.filter((identifier) => actualSet.has(identifier)).length,
    actualLength: actual.length,
    expectedLength: expected.length,
    mismatchedPositions,
  };
}

function safeFailure(error: unknown): { errorName: string; sqlState: string | null } {
  return {
    errorName: error instanceof Error ? error.constructor.name : 'UnknownError',
    sqlState: record(error) && typeof error.code === 'string' ? error.code : null,
  };
}

function inside(parent: string, child: string): boolean {
  const childRelative = relative(parent, child);
  return (
    childRelative !== '' && childRelative !== '..' && !childRelative.startsWith('../') && !isAbsolute(childRelative)
  );
}

async function writePrivateArtifact(outputPath: string, artifact: unknown): Promise<void> {
  const privateRoot = resolve('.boardsesh/research-private');
  const resolvedOutput = resolve(outputPath);
  if (!inside(privateRoot, resolvedOutput)) {
    throw new Error('Parity output must be inside .boardsesh/research-private');
  }
  await mkdir(dirname(resolvedOutput), { recursive: true, mode: 0o700 });
  const actualParent = await realpath(dirname(resolvedOutput));
  const actualPrivateRoot = await realpath(privateRoot);
  if (actualParent !== actualPrivateRoot && !inside(actualPrivateRoot, actualParent)) {
    throw new Error('Parity output parent escapes the private directory');
  }
  const output = await open(
    resolvedOutput,
    constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW,
    0o600,
  );
  try {
    await output.chmod(0o600);
    await output.writeFile(JSON.stringify(artifact, null, 2) + '\n');
  } finally {
    await output.close();
  }
}

async function main(): Promise<void> {
  const [expectedPath, outputPath, limitArgument] = process.argv.slice(2);
  const limit = limitArgument === undefined ? Number.POSITIVE_INFINITY : Number(limitArgument);
  if (
    !expectedPath ||
    !outputPath ||
    process.argv.length > 5 ||
    (limitArgument !== undefined && (!Number.isSafeInteger(limit) || limit < 1))
  ) {
    throw new Error(
      'Usage: vp exec node --import tsx scripts/recommendation-research/parity.ts expected.json output.json [limit]',
    );
  }
  const expected = parseExpectedArtifact(JSON.parse(await readFile(expectedPath, 'utf8')) as unknown);
  const expectedByKey = new Map(expected.baseline.map((entry) => [`${entry.cohort}:${entry.variant}`, entry]));
  const cases = COHORTS.flatMap((cohort) => cohort.variants.map((variant) => ({ cohort, variant })));
  const currentKeys = cases.map(
    ({ cohort, variant }) => `${cohort.boardType}:${cohort.layoutId}:${cohort.sizeId}:${cohort.angle}:${variant}`,
  );
  if (expectedByKey.size !== currentKeys.length || currentKeys.some((key) => !expectedByKey.has(key))) {
    throw new Error('Expected artifact must cover every current production cohort/variant exactly once');
  }
  const dialect = new PgDialect();
  // Keep the ESM runner's top-level await out of tsx's CommonJS script wrapper.
  const { withReplica } = await import('./replica.mjs');
  const report = await withReplica(async (transaction, guard) => {
    const results: Array<Record<string, unknown>> = [];
    for (const { cohort, variant } of cases.slice(0, limit)) {
      const cohortKey = `${cohort.boardType}:${cohort.layoutId}:${cohort.sizeId}:${cohort.angle}`;
      const expectedRow = expectedByKey.get(`${cohortKey}:${variant}`)!;
      const params: RecommendationQueryParams = {
        type: COHORT_VARIANTS[variant].type,
        target: cohortTarget(cohort),
        ...getSizeFullnessTiers(cohort.boardType, cohort.sizeId),
        gradeBand: null,
        excludeUserId: null,
        freshWindowDays: 365,
      };
      let rankedQueryMs: number | null = null;
      let countQueryMs: number | null = null;
      const startedAt = performance.now();
      try {
        const result = await transaction.savepoint(async (savepoint) => {
          const rankedQuery = dialect.sqlToQuery(buildRecommendationRefsSql(params, 0, 50));
          const rankStartedAt = performance.now();
          const actualRows = await savepoint.unsafe(rankedQuery.sql, rankedQuery.params);
          rankedQueryMs = Math.round((performance.now() - rankStartedAt) * 100) / 100;
          const actualIds = actualRows.map((row) => {
            if (typeof row.climb_uuid !== 'string') {
              throw new Error('Production query returned an invalid climb reference');
            }
            return row.climb_uuid;
          });
          const countQuery = dialect.sqlToQuery(buildRecommendationCountSql(params));
          const countStartedAt = performance.now();
          const countRows = await savepoint.unsafe(countQuery.sql, countQuery.params);
          countQueryMs = Math.round((performance.now() - countStartedAt) * 100) / 100;
          const candidateCount = Number(countRows[0]?.count);
          if (!Number.isSafeInteger(candidateCount) || candidateCount < 0) {
            throw new Error('Production count returned an invalid candidate count');
          }
          return {
            cohort: cohortKey,
            variant,
            status: 'queried',
            ...compareRankings(actualIds, expectedRow.ids),
            candidateCount,
            expectedCandidateCount: expectedRow.candidateCount,
            candidateCountMatch: candidateCount === expectedRow.candidateCount,
            candidateBoundsMatch: actualIds.length === Math.min(50, candidateCount),
          };
        });
        results.push({ ...result, rankedQueryMs, countQueryMs });
        console.log(
          JSON.stringify({
            cohort: cohortKey,
            variant,
            status: result.status,
            exactOrderMatch: result.exactOrderMatch,
            candidateCountMatch: result.candidateCountMatch,
            rankedQueryMs,
            countQueryMs,
          }),
        );
      } catch (error: unknown) {
        const failure = {
          cohort: cohortKey,
          variant,
          status: 'query_failed',
          ...safeFailure(error),
          rankedQueryMs,
          countQueryMs,
          elapsedMs: Math.round(performance.now() - startedAt),
        };
        results.push(failure);
        console.log(JSON.stringify(failure));
      }
    }
    const snapshotDeltaSeconds = (guard.snapshot_at.getTime() - Date.parse(expected.snapshotAt)) / 1000;
    return {
      expectedSnapshotAt: expected.snapshotAt,
      sqlSnapshotAt: guard.snapshot_at,
      sqlReplayAt: guard.replay_at,
      snapshotDeltaSeconds,
      separateSnapshots: true,
      snapshotRacePossible: true,
      comparisonScope: Number.isFinite(limit) && limit < cases.length ? 'sample' : 'all_current_cohorts',
      expectedCases: cases.length,
      testedCases: results.length,
      exactMatches: results.filter(
        (result) =>
          result.exactOrderMatch === true &&
          result.candidateCountMatch === true &&
          result.candidateBoundsMatch === true,
      ).length,
      failedQueries: results.filter((result) => result.status === 'query_failed').length,
      limitations: [
        'SQL uses one repeatable-read snapshot; Python expectations were extracted earlier. Differences can reflect intervening replica changes or Fresh time-boundary movement. Exact observed matches establish parity for these snapshots, not a universal numerical/collation proof.',
      ],
      results,
    };
  });
  await writePrivateArtifact(outputPath, report);
  console.log(
    JSON.stringify({
      outputPath,
      testedCases: report.testedCases,
      exactMatches: report.exactMatches,
      failedQueries: report.failedQueries,
    }),
  );
  if (report.exactMatches !== report.testedCases || report.failedQueries > 0) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main().catch((error: unknown) => {
    console.error(JSON.stringify({ status: 'parity_failed', ...safeFailure(error) }));
    process.exitCode = 1;
  });
}
