import { and, eq, inArray } from 'drizzle-orm';
import { boardPlacements } from '@boardsesh/db/schema';
import { isSyncFenceError } from '@boardsesh/db/queries';

import { fetchCatalogDelta, type KilterCatalogDeltaRecord } from '../api/catalog-delta';
import { KilterApiError } from '../api/errors';
import type { KilterTokenProvider } from '../api/token-provider';
import {
  advanceCheckpoint,
  publishBaseline,
  readCatalogProgress,
  readStoredLayouts,
  recordBaselineStart,
  withCatalogWriterLease,
  type CatalogControlWrite,
  type CatalogCoverage,
  type CatalogLayoutDefinition,
} from './catalog-control';
import { loadCatalogLayouts, type CatalogLayouts } from './catalog-layouts';
import {
  buildDeltaQueries,
  catalogMappingVersion,
  groupDelta,
  isFullRefreshDue,
  isFullRetryHeldBack,
  isHousekeepingDue,
  mergeLayoutDefinitions,
  type CatalogDelta,
  type CatalogPlacement,
} from './catalog-plan';
import { dropUnlinkedSources, zeroMissingSources } from './catalog-source-removal';
import {
  replayAllCatalogStats,
  restampUnchangedStats,
  saveCatalogSourceStats,
  type CatalogSourceStatsResult,
  type CatalogStatsWriteOptions,
} from './catalog-source-stats';
import { catalogStatSourceKey } from './catalog-stat-fold';
import { runCatalogPass, type KilterCatalogSummary, type SyncKilterCatalogArgs } from './catalog-sync';
import { buildLayoutResolver } from './layout-resolver';
import { recomputeMaterializedTotals } from './stats-repair';

/** A refresh normally takes a minute or two; past this, stop and let the next tick start again. */
export const INCREMENTAL_TIMEOUT_MS = 30 * 60_000;

/** No finished full import to build on, and the last attempt is too recent to repeat. */
export class CatalogBaselineBackoffError extends Error {
  constructor(public readonly lastAttemptAt: Date | null) {
    super('The last full Kilter import did not finish; waiting before another attempt');
    this.name = 'CatalogBaselineBackoffError';
  }
}

type RefreshContext = {
  args: SyncKilterCatalogArgs;
  write: CatalogControlWrite;
  signal: AbortSignal;
  tokens: ReturnType<typeof createTokenSession>;
  log: (message: string) => void;
  /** Reports a problem the run carries on from. */
  report: (error: unknown) => void;
  startedAt: Date;
};

/** One access token for the whole refresh, re-minted only when Kilter rejects it. */
function createTokenSession(provider: KilterTokenProvider) {
  let token: string | null = null;
  const current = async () => (token ??= await provider());
  const renew = async () => (token = await provider());
  return {
    request: async <Result>(call: (accessToken: string) => Promise<Result>): Promise<Result> => {
      try {
        return await call(await current());
      } catch (error) {
        if (error instanceof KilterApiError && error.code === 'unauthorized') {
          return call(await renew());
        }
        throw error;
      }
    },
    /** A pass asks once at its start, and again only after a 401. */
    forPass: (): KilterTokenProvider => {
      let asked = false;
      return () => {
        if (asked) {
          return renew();
        }
        asked = true;
        return current();
      };
    },
  };
}

/** A Kilter failure the run can carry on from. A 429 is not: its wait must reach the runner. */
function isSurvivable(error: unknown, signal: AbortSignal): boolean {
  return (
    error instanceof KilterApiError && error.code !== 'rate_limited' && !signal.aborted && !isSyncFenceError(error)
  );
}

function loadLayouts({ args, tokens, signal, log }: RefreshContext): Promise<CatalogLayouts> {
  return tokens.request((accessToken) =>
    loadCatalogLayouts({
      db: args.db,
      accessToken,
      log,
      signal,
      reference: args.reference,
      layoutUuids: args.layoutUuids,
    }),
  );
}

async function loadMappingVersion(
  db: SyncKilterCatalogArgs['db'],
  definitions: CatalogLayoutDefinition[],
): Promise<string> {
  const layoutIds = [...new Set(definitions.filter((entry) => entry.isListed).map((entry) => entry.layoutId))];
  const placements: CatalogPlacement[] =
    layoutIds.length === 0
      ? []
      : await db
          .select({ layoutId: boardPlacements.layoutId, id: boardPlacements.id, holeId: boardPlacements.holeId })
          .from(boardPlacements)
          .where(and(eq(boardPlacements.boardType, 'kilter'), inArray(boardPlacements.layoutId, layoutIds)));
  return catalogMappingVersion(definitions, placements);
}

/** The saved layouts in the shape a pass reads, for a refresh that did not ask Kilter for them. */
async function layoutsFromStored(
  db: SyncKilterCatalogArgs['db'],
  definitions: CatalogLayoutDefinition[],
): Promise<CatalogLayouts> {
  const byBoardLayout = new Map<number, string[]>();
  for (const definition of definitions) {
    if (definition.isListed) {
      byBoardLayout.set(definition.layoutId, [
        ...(byBoardLayout.get(definition.layoutId) ?? []),
        definition.layoutUuid,
      ]);
    }
  }
  return {
    byBoardLayout,
    allLayoutIds: new Set(byBoardLayout.keys()),
    layoutsUnmapped: 0,
    resolver: await buildLayoutResolver(db),
    reference: null,
    receivedLayouts: [],
  };
}

/** Everything that changed since `since`, and the moment the answer is complete up to. */
async function fetchDelta(
  { tokens, signal }: RefreshContext,
  definitions: CatalogLayoutDefinition[],
  since: Date,
): Promise<{ delta: CatalogDelta; deltaRows: number; unknownLayoutRows: number; completeThrough: Date }> {
  const queries = buildDeltaQueries(definitions, since);
  if (queries.length === 0) {
    throw new KilterApiError('powersync', 'No listed Kilter layout to ask for changes');
  }
  const completeThrough = new Date();
  const records: KilterCatalogDeltaRecord[] = [];
  for (const query of queries) {
    signal.throwIfAborted();
    for (const record of await tokens.request((accessToken) => fetchCatalogDelta(accessToken, query, signal))) {
      records.push(record);
    }
  }
  return { ...groupDelta(records, definitions), deltaRows: records.length, completeThrough };
}

function addStats(summary: KilterCatalogSummary, outcome: CatalogSourceStatsResult): void {
  summary.statsUpserted += outcome.sent;
  summary.statsWritten += outcome.written;
}

/** Fold the closing change request of a full import into its summary. */
function addPass(summary: KilterCatalogSummary, pass: KilterCatalogSummary): void {
  for (const key of [
    'climbsSeen',
    'climbsUnmapped',
    'canonicalsInserted',
    'aliasesUpserted',
    'statsUpserted',
    'statsWritten',
    'selfAliasesBackfilled',
    'canonicalsRelisted',
    'relistsBlockedByDeletionHistory',
    'climbsRerouted',
    'skipsRecorded',
    'skipsResolved',
  ] as const) {
    summary[key] += pass[key];
  }
  summary.skipsWriteFailed ||= pass.skipsWriteFailed;
}

function runPass(
  context: RefreshContext,
  stats: CatalogStatsWriteOptions,
  pass: Pick<
    Parameters<typeof runCatalogPass>[0],
    'layouts' | 'delta' | 'housekeeping' | 'onServedStats' | 'onClimbsRead'
  >,
): Promise<KilterCatalogSummary> {
  const { args, write, signal, tokens } = context;
  const { mode: _mode, onTelemetry: _onTelemetry, ...passArgs } = args;
  return runCatalogPass({
    ...passArgs,
    ...pass,
    tokenProvider: tokens.forPass(),
    transaction: write,
    signal,
    applyStats: (rows) => saveCatalogSourceStats(args.db, write, rows, stats),
  });
}

/**
 * Read every layout, then ask for whatever changed while that ran. Counts only
 * rise until every contribution is saved; the closing replay may lower them.
 */
async function runFullRefresh(context: RefreshContext, preloaded?: CatalogLayouts): Promise<KilterCatalogSummary> {
  const { args, write, signal, log, report, startedAt } = context;
  const { db } = args;
  const partial = args.layoutUuids !== undefined;
  // Only the change request carries edited names, descriptions and setters. Ask
  // from the previous checkpoint, or edits made between it and this start are lost.
  const previous = partial ? null : (await readCatalogProgress(db)).coverage?.confirmedThrough;
  const changesSince = previous && previous < startedAt ? previous : startedAt;
  if (!partial) {
    await recordBaselineStart(write, startedAt);
  }
  const layouts = preloaded ?? (await loadLayouts(context));
  const servedKeys = new Set<string>();
  const readClimbs = new Set<string>();
  const onServedStats: Parameters<typeof runPass>[2]['onServedStats'] = (stats) => {
    for (const stat of stats) {
      servedKeys.add(catalogStatSourceKey(stat));
    }
  };
  const raiseOnly: CatalogStatsWriteOptions = { policy: 'raise-only', confirmedAt: null };
  const summary = await runPass(context, raiseOnly, {
    layouts,
    onServedStats,
    onClimbsRead: (climbUuids) => {
      for (const climbUuid of climbUuids) {
        readClimbs.add(climbUuid);
      }
    },
  });
  if (partial) {
    return summary;
  }

  const { definitions, undefinedLayouts } = mergeLayoutDefinitions(layouts, await readStoredLayouts(db));
  let completeThrough: Date | null = null;
  let deltaRows = 0;
  let unknownLayoutRows = 0;
  if (undefinedLayouts.length > 0) {
    report(new Error(`Kilter sent no definition for layout(s) ${undefinedLayouts.join(', ')}`));
  } else {
    try {
      const changes = await fetchDelta(context, definitions, changesSince);
      addPass(
        summary,
        await runPass(context, raiseOnly, {
          layouts: await layoutsFromStored(db, definitions),
          delta: changes.delta,
          housekeeping: false,
          onServedStats,
        }),
      );
      ({ completeThrough, deltaRows, unknownLayoutRows } = changes);
    } catch (error) {
      // The import itself is saved and complete up to its start. Only the
      // incremental refreshes that would build on it have to wait.
      if (!isSurvivable(error, signal)) {
        throw error;
      }
      report(error);
    }
  }
  if (summary.skipsWriteFailed) {
    completeThrough = null;
    report(new Error('Kilter climbs that could not be imported were not recorded'));
  }

  signal.throwIfAborted();
  const zeroed = await zeroMissingSources(db, write, { servedKeys, readClimbs });
  if (zeroed.refused) {
    report(new Error(`Kilter left out ${zeroed.missing} of ${zeroed.counted} counted statistics; keeping them`));
  }
  addStats(summary, await dropUnlinkedSources(db, write));
  addStats(summary, await replayAllCatalogStats(db, write, (completeThrough ?? startedAt).toISOString()));
  const totalsRepaired = await write((transaction) => recomputeMaterializedTotals(transaction));
  signal.throwIfAborted();
  if (completeThrough) {
    const mappingVersion = await loadMappingVersion(db, definitions);
    await publishBaseline(write, { layouts: definitions, mappingVersion, confirmedThrough: completeThrough });
  }
  log(
    `[kilter-catalog] full import closed: ${JSON.stringify({
      certified: completeThrough !== null,
      missingSources: zeroed.missing,
      totalsRepaired,
    })}`,
  );
  args.onTelemetry?.({
    mode: 'full',
    housekeeping: true,
    deltaRows,
    unknownLayoutRows,
    changedRows: summary.statsWritten,
    checkpointAgeMs: null,
    executionMs: Date.now() - startedAt.getTime(),
  });
  return summary;
}

/** Read only what changed since the last refresh, then move the checkpoint. */
async function runIncrementalRefresh(
  context: RefreshContext,
  plan: {
    coverage: CatalogCoverage;
    stored: CatalogLayoutDefinition[];
    /** Kilter's current reference data, on a housekeeping run that managed to read it. */
    received: CatalogLayouts | null;
    housekeeping: boolean;
  },
): Promise<KilterCatalogSummary> {
  const { args, write, signal, startedAt } = context;
  const { coverage, stored, received, housekeeping } = plan;
  const checkpointAgeMs = startedAt.getTime() - coverage.confirmedThrough.getTime();
  const { delta, deltaRows, unknownLayoutRows, completeThrough } = await fetchDelta(
    context,
    stored,
    coverage.confirmedThrough,
  );
  const confirmedAt = completeThrough.toISOString();
  const layouts = await layoutsFromStored(args.db, stored);
  const summary = await runPass(
    context,
    { policy: 'authoritative', confirmedAt },
    {
      layouts: received ? { ...layouts, resolver: received.resolver, reference: received.reference } : layouts,
      delta,
      housekeeping,
    },
  );
  if (summary.skipsWriteFailed) {
    throw new Error('Kilter climbs that could not be imported were not recorded; keeping the checkpoint');
  }
  if (housekeeping) {
    // Housekeeping is what applies Kilter's deletions, which can unlink a duplicate.
    addStats(summary, await dropUnlinkedSources(args.db, write));
    addStats(summary, await restampUnchangedStats(args.db, write, confirmedAt));
  }
  signal.throwIfAborted();
  await advanceCheckpoint(write, completeThrough);
  args.onTelemetry?.({
    mode: 'incremental',
    housekeeping,
    deltaRows,
    unknownLayoutRows,
    changedRows: summary.statsWritten,
    checkpointAgeMs,
    executionMs: Date.now() - startedAt.getTime(),
  });
  return summary;
}

async function refresh(context: RefreshContext): Promise<KilterCatalogSummary> {
  const { args, signal, log, report, startedAt } = context;
  const requested = args.mode ?? 'full';
  if (args.layoutUuids !== undefined && requested === 'incremental') {
    throw new Error('An incremental Kilter refresh cannot be limited to some layouts');
  }
  if (args.layoutUuids !== undefined || requested === 'full') {
    return runFullRefresh(context);
  }

  const now = startedAt.getTime();
  const { coverage, baselineStartedAt } = await readCatalogProgress(args.db);
  const heldBack = isFullRetryHeldBack(baselineStartedAt, now);
  if (!coverage) {
    if (requested === 'incremental') {
      throw new Error('An incremental Kilter refresh needs one finished full import first');
    }
    if (heldBack) {
      throw new CatalogBaselineBackoffError(baselineStartedAt);
    }
    return runFullRefresh(context);
  }
  const mayRunFull = requested === 'auto' && !heldBack;
  if (mayRunFull && isFullRefreshDue(coverage.baselineCompletedAt, now)) {
    return runFullRefresh(context);
  }

  const stored = await readStoredLayouts(args.db);
  const housekeeping = isHousekeepingDue(coverage.confirmedThrough, now);
  let received: CatalogLayouts | null = null;
  if (housekeeping) {
    try {
      received = await loadLayouts(context);
    } catch (error) {
      // PowerSync being down must not stop climbs and counts: the saved layouts
      // are enough for those.
      if (!isSurvivable(error, signal)) {
        throw error;
      }
      log('[kilter-catalog] no reference data this run; using the saved layouts');
      report(error);
    }
  }
  if (received && mayRunFull) {
    const { definitions } = mergeLayoutDefinitions(received, stored);
    if ((await loadMappingVersion(args.db, definitions)) !== coverage.mappingVersion) {
      log('[kilter-catalog] layouts or placements changed; running a full import');
      return runFullRefresh(context, received);
    }
  }

  const deadline = new AbortController();
  const timer = setTimeout(
    () => deadline.abort(new KilterApiError('timeout', 'Incremental Kilter refresh ran out of time')),
    INCREMENTAL_TIMEOUT_MS,
  );
  timer.unref();
  try {
    return await runIncrementalRefresh(
      { ...context, signal: AbortSignal.any([signal, deadline.signal]) },
      { coverage, stored, received, housekeeping },
    );
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Refresh Kilter's shared catalog. Every writer goes through here, one at a time.
 * See docs/data/kilter-sync.md for the modes and the checkpoint.
 */
export async function syncKilterCatalog(args: SyncKilterCatalogArgs): Promise<KilterCatalogSummary> {
  return withCatalogWriterLease(args, ({ write, signal }) => {
    const log = args.log ?? (() => {});
    return refresh({
      args,
      write,
      signal,
      tokens: createTokenSession(args.tokenProvider),
      log,
      report: (error) => {
        log(`[kilter-catalog] ${error instanceof Error ? error.message : String(error)}`);
        args.onStepError?.(error);
      },
      startedAt: new Date(),
    });
  });
}
