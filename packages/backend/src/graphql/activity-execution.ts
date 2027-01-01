import { parseDailySessionId } from './resolvers/social/session-feed-scope';
import {
  execute,
  getOperationAST,
  GraphQLError,
  Kind,
  valueFromASTUntyped,
  type ExecutionArgs,
  type ExecutionResult,
  type GraphQLObjectType,
  type FragmentDefinitionNode,
} from 'graphql';
import { collectFields, collectSubfields } from 'graphql/execution/collectFields';
import type { Plugin } from 'graphql-yoga';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { checkRateLimit } from '../utils/rate-limiter';
import { startActivityRead, type ActivityRead } from './activity-quota';

const history = new Set([
  'userTicks',
  'userTicksPage',
  'userAscentsFeed',
  'userGroupedAscentsFeed',
  'userLoggedSetters',
  'userAscentCaptionMatches',
  'profileBenchmarks',
  'profileSummary',
]);
const discovery = new Set([
  'followers',
  'following',
  'searchUsers',
  'searchUsersAndSetters',
  'globalAscentsFeed',
  'followingAscentsFeed',
  'userVideos',
  'userBetaLinks',
  'globalCommentFeed',
]);
const player = new Set(['climbLogs', 'followingClimbAscents', 'climbVideos', 'betaLinks']);
const detail = new Set([
  'climbLogs',
  'followingClimbAscents',
  'activityFeed',
  'trendingFeed',
  'crewFeed',
  'sessionGroupedFeed',
  'sessionDetail',
  'sessionSummary',
  'logExtras',
  'climbVideo',
  'climbVideos',
  'climbVideoFeed',
  'betaLinks',
  'recentBetaLinks',
  'comments',
  'voteSummary',
  'bulkVoteSummaries',
  'crewVideoRings',
  'hostedBetaVideos',
  'climbVideoPlaybacks',
  'climbVideoPlayback',
  'betaLinkPreview',
]);

export function activityFields(args: ExecutionArgs) {
  const operation = getOperationAST(args.document, args.operationName);
  const root = args.schema.getQueryType();
  if (!root || operation?.operation !== 'query') {
    return null;
  }
  const fragments: Record<string, FragmentDefinitionNode> = Object.create(null);
  for (const fragment of args.document.definitions) {
    if (fragment.kind === Kind.FRAGMENT_DEFINITION) {
      fragments[fragment.name.value] = fragment;
    }
  }
  const variables: Record<string, unknown> = Object.create(null);
  for (const variable of operation.variableDefinitions ?? []) {
    if (variable.defaultValue) {
      variables[variable.variable.name.value] = valueFromASTUntyped(variable.defaultValue);
    }
  }
  Object.assign(variables, args.variableValues);
  const ctx = args.contextValue as ConnectionContext;
  const names: string[] = [];
  const individualKeys = new Map<string, string[]>();
  const read: ActivityRead = { fields: 0, profiles: [], legacy: false };
  for (const [alias, nodes] of collectFields(args.schema, fragments, variables, root, operation.selectionSet)) {
    const field = nodes[0];
    const name = field.name.value;
    if (!history.has(name) && !discovery.has(name) && !detail.has(name)) {
      continue;
    }
    let guestSummary = false;
    if (name === 'profileSummary') {
      const type = args.schema.getType('ProfileSummary') as GraphQLObjectType;
      const selected = collectSubfields(args.schema, fragments, variables, type, nodes);
      const keys = [...selected]
        .filter(([, fields]) => ['topSends', 'recap', 'yearRecap'].includes(fields[0].name.value))
        .map(([key]) => key);
      if (!keys.length) {
        if (ctx?.isAuthenticated && ctx.userId) {
          continue;
        }
        // Meter the target even for a charts-only request from a guest.
        guestSummary = true;
      }
      individualKeys.set(alias, keys);
    }
    if (name === 'profileBenchmarks') {
      const type = args.schema.getType('ProfileBenchmarks') as GraphQLObjectType;
      const period = args.schema.getType('ProfileBenchmarkPeriod') as GraphQLObjectType;
      const keys = [...collectSubfields(args.schema, fragments, variables, type, nodes)]
        .filter(
          ([, fields]) =>
            fields[0].name.value === 'period' &&
            [...collectSubfields(args.schema, fragments, variables, period, fields).values()].some(
              (sub) => sub[0].name.value === 'examples',
            ),
        )
        .map(([key]) => key);
      if (!keys.length) {
        continue;
      }
      individualKeys.set(alias, keys);
    }
    if (name === 'sessionDetail' && !ctx?.isAuthenticated) {
      // The public share renderer uses only this bounded summary. An event,
      // roster or owner id in any fragment must still use the reader quota.
      const aggregate = new Set([
        'sessionName',
        'totalSends',
        'totalFlashes',
        'durationMinutes',
        'lastTickAt',
        'boardTypes',
        'gradeDistribution',
        'previewNames',
        'tickCount',
        'previewGrades',
        '__typename',
      ]);
      const type = args.schema.getType('SessionDetail') as GraphQLObjectType;
      if (
        [...collectSubfields(args.schema, fragments, variables, type, nodes).values()].every((fields) =>
          aggregate.has(fields[0].name.value),
        )
      ) {
        continue;
      }
    }
    const values = Object.fromEntries(
      (field.arguments ?? []).map((arg) => [arg.name.value, valueFromASTUntyped(arg.value, variables)]),
    );
    const input = values.input as { userId?: unknown; offset?: number; entityType?: string } | undefined;
    if (name === 'voteSummary' || name === 'bulkVoteSummaries' || name === 'comments') {
      const entity = values.entityType ?? input?.entityType;
      if (entity !== 'tick' && entity !== 'session' && entity !== 'climb_video') {
        continue;
      }
    }
    const target =
      values.userId ??
      input?.userId ??
      (name === 'sessionDetail' && typeof values.sessionId === 'string'
        ? parseDailySessionId(values.sessionId)?.userId
        : undefined);
    if (discovery.has(name) && Number(values.offset ?? input?.offset) > 1000) {
      throw new GraphQLError('Discovery offset exceeds 1000', { extensions: { code: 'BAD_USER_INPUT' } });
    }
    // Only a field scoped by the authenticated userId can use the local owner
    // guard. Never exempt feeds containing other people's activity.
    if (history.has(name) && ctx?.isAuthenticated && ctx.userId && target === ctx.userId) {
      try {
        checkRateLimit('own-history:' + ctx.userId, 120, 60000);
      } catch {
        throw new GraphQLError('Slow down', { extensions: { code: 'RATE_LIMITED', retryAfterSeconds: 60 } });
      }
      continue;
    }
    if (typeof target === 'string' || typeof target === 'number') {
      read.profiles.push(String(target));
    }
    read.fields++;
    read.legacy = (read.fields === 1 || read.legacy) && name === 'userTicks';
    read.player = (read.fields === 1 || !!read.player) && player.has(name);
    read.aggregatesOnly = (read.fields === 1 || !!read.aggregatesOnly) && guestSummary;
    names.push(alias);
  }
  return read.fields ? { read, names, individualKeys } : null;
}

// Count occurrences in the completed GraphQL selection (including nested and
// repeated aliases). Plain objects inside a list are records. Scalar arrays
// such as climb characteristics are covered by the byte limit.
export function activityRows(entry: unknown): number {
  if (!entry || typeof entry !== 'object') {
    return 0;
  }
  if (Array.isArray(entry)) {
    return entry.reduce<number>((sum, row) => sum + (row && typeof row === 'object' ? 1 : 0) + activityRows(row), 0);
  }
  return Object.values(entry).reduce<number>((sum, row) => sum + activityRows(row), 0);
}

function failed(error: unknown) {
  return {
    errors: [
      error instanceof GraphQLError
        ? error
        : new GraphQLError('Activity temporarily unavailable', { extensions: { code: 'SERVICE_UNAVAILABLE' } }),
    ],
  };
}

/** HTTP and WebSocket share admission and settlement, including partial responses. */
export async function executeActivity<T extends ExecutionResult | AsyncIterable<ExecutionResult>>(
  args: ExecutionArgs,
  run: () => PromiseLike<T> | T,
): Promise<T | ExecutionResult> {
  let scope: ReturnType<typeof activityFields>;
  let finish: Awaited<ReturnType<typeof startActivityRead>>;
  try {
    scope = activityFields(args);
    if (!scope) {
      return run();
    }
    finish = await startActivityRead(args.contextValue as ConnectionContext, scope.read);
  } catch (error) {
    return failed(error);
  }
  let settled = false;
  try {
    const result = await run();
    if (Symbol.asyncIterator in result) {
      return failed(new GraphQLError('Activity requires a single result'));
    }
    const response = result as ExecutionResult;
    let rows = 0;
    for (const alias of scope.names) {
      const entry = response.data?.[alias];
      const keys = scope.individualKeys.get(alias);
      if (entry != null) {
        rows += keys
          ? keys.reduce((count, key) => count + activityRows([(entry as Record<string, unknown>)[key]]), 0)
          : Math.max(1, activityRows(entry));
      }
    }
    const bytes = Buffer.byteLength(JSON.stringify(response));
    settled = true;
    try {
      await finish(rows, bytes);
    } catch (error) {
      return failed(error);
    }
    return result;
  } finally {
    if (!settled) {
      await finish(0, 0).catch(() => undefined);
    }
  }
}

export const executeSocketActivity = (args: ExecutionArgs) => executeActivity(args, () => execute(args));
export function activityQuotaPlugin(): Plugin {
  return {
    onExecute({ executeFn, setExecuteFn }) {
      setExecuteFn((args) => executeActivity(args, () => executeFn(args)));
    },
  };
}
