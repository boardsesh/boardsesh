import { AsyncLocalStorage } from 'node:async_hooks';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { GraphQLError } from 'graphql';
import { ReadObservation } from '@boardsesh/db/client/read-observation';
import { BOARD_LOOKUP_HEADER, BOARD_LOOKUP_TIMEOUT_MS } from '@boardsesh/shared-schema/board-lookup';
import { searchPressure } from '../db/search-transactions';
import { logger } from '../utils/logger';
import { logSlowRead } from './resolvers/shared/slow-read-log';

const lookupScope = new AsyncLocalStorage<BoardRequest>();
const LOOKUP_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

type Phase = 'beforeResolver' | 'lookup' | 'access' | 'projection' | 'afterResolver';

type HttpResponse = Pick<ServerResponse, 'destroyed' | 'writableFinished'>;

class BoardRequest {
  readonly boards = new WeakSet<object>();
  readonly startedAt = performance.now();
  readonly reads = new ReadObservation(() => this.checkBudget());
  phase: Phase = 'beforeResolver';
  resolverStartedAt?: number;
  resolverFinishedAt?: number;
  expired = false;
  failed = false;

  constructor(
    readonly lookupId: string,
    readonly response: HttpResponse,
  ) {}

  get disconnected() {
    return this.response.destroyed && !this.response.writableFinished;
  }

  async run<Result>(work: () => Promise<Result>): Promise<Result> {
    try {
      this.checkBudget();
      const result = await this.reads.run(work);
      this.checkBudget();
      return result;
    } catch (error) {
      this.failed = true;
      // Drizzle wraps a pre-dispatch refusal with the SQL and parameters.
      // Keep that wrapper out of the GraphQL database-error reporting path.
      if (this.expired) {
        throw lookupTimeout();
      }
      throw error;
    }
  }

  checkBudget() {
    if (this.disconnected || performance.now() - this.startedAt >= BOARD_LOOKUP_TIMEOUT_MS) {
      this.expired = true;
      throw lookupTimeout();
    }
  }

  sample() {
    return {
      elapsedMs: Math.round(performance.now() - this.startedAt),
      phase: this.phase,
      reads: this.reads.snapshot(),
      searches: searchPressure(),
    };
  }
}

function lookupTimeout() {
  return new GraphQLError('Board lookup timed out', { extensions: { code: 'SERVICE_UNAVAILABLE' } });
}

/** GraphQL resolves these fields after the parent returns. The same field
 * can also be on an unrelated sibling board in the same operation. */
export function runBoardPrivacyRead<Result>(board: object, work: () => Promise<Result>) {
  const trace = lookupScope.getStore();
  return trace?.boards.has(board) ? trace.run(work) : work();
}

/** The header can only opt this caller's board read into a shorter lifetime.
 * It grants no privileges. Never copy incoming credentials or URLs into logs. */
export async function handleBoardLookupRequest<Result>(
  request: Pick<IncomingMessage, 'headers'>,
  response: HttpResponse,
  handle: () => Promise<Result>,
): Promise<Result> {
  const lookupId = request.headers[BOARD_LOOKUP_HEADER];
  if (typeof lookupId !== 'string' || !LOOKUP_ID.test(lookupId)) {
    return handle();
  }

  const trace = new BoardRequest(lookupId, response);
  const samples: ReturnType<BoardRequest['sample']>[] = [];
  const timers = [1000, BOARD_LOOKUP_TIMEOUT_MS - 200].map((delay) =>
    setTimeout(() => samples.push(trace.sample()), delay),
  );
  try {
    return await lookupScope.run(trace, handle);
  } catch (error) {
    trace.failed = true;
    throw error;
  } finally {
    for (const timer of timers) {
      clearTimeout(timer);
    }
    const finishedAt = performance.now();
    const durationMs = Math.round(finishedAt - trace.startedAt);
    if (durationMs >= 1000 || trace.failed || trace.disconnected) {
      logger.warn('[boardBySlug] HTTP lookup', {
        lookupId,
        durationMs,
        beforeResolverMs:
          trace.resolverStartedAt === undefined ? undefined : Math.round(trace.resolverStartedAt - trace.startedAt),
        afterResolverMs:
          trace.resolverFinishedAt === undefined ? undefined : Math.round(finishedAt - trace.resolverFinishedAt),
        disconnected: trace.disconnected,
        expired: trace.expired,
        failed: trace.failed,
        samples,
        reads: trace.reads.snapshot(),
      });
    }
  }
}

/** Only boardBySlug's small route selection is covered. Never apply a web
 * read deadline to sibling GraphQL fields, mutations or the websocket path. */
export async function runBoardLookup<Result>(
  routeOnly: boolean,
  work: (enter: (phase: 'access' | 'projection') => void) => Promise<Result>,
): Promise<Result> {
  const trace = routeOnly ? lookupScope.getStore() : undefined;
  const startedAt = performance.now();
  let accessStartedAt: number | undefined;
  let projectionStartedAt: number | undefined;
  let failed = false;
  const enter = (phase: 'access' | 'projection') => {
    trace?.checkBudget();
    if (trace) {
      trace.phase = phase;
    }
    if (phase === 'access') {
      accessStartedAt = performance.now();
    } else {
      projectionStartedAt = performance.now();
    }
  };
  try {
    if (!trace) {
      return await work(enter);
    }
    trace.resolverStartedAt = startedAt;
    trace.phase = 'lookup';
    const result = await trace.run(() => work(enter));
    if (typeof result === 'object' && result !== null) {
      trace.boards.add(result);
    }
    return result;
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    const finishedAt = performance.now();
    if (trace) {
      trace.resolverFinishedAt = finishedAt;
      trace.phase = 'afterResolver';
    }
    logSlowRead('boardBySlug', startedAt, {
      lookupId: trace?.lookupId,
      projection: routeOnly ? 'route' : 'full',
      lookupMs: Math.round((accessStartedAt ?? finishedAt) - startedAt),
      accessMs:
        accessStartedAt === undefined ? undefined : Math.round((projectionStartedAt ?? finishedAt) - accessStartedAt),
      projectionMs: projectionStartedAt === undefined ? undefined : Math.round(finishedAt - projectionStartedAt),
      failed,
    });
  }
}
