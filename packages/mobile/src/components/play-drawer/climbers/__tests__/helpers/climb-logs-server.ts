// A `climbLogs` server in memory: the real hooks and the real query client run
// against it, so a test counts requests and reads rows the way the app would.
import { GET_CLIMB_LOGS, GET_CLIMB_LOGS_WITHOUT_SOCIAL } from '@boardsesh/graphql/operations';
import type { ClimbLogsInput } from '@boardsesh/shared-schema';
import type { ClimberLog } from '../../climber-log-model';

const PAGE = 20;

export function serverLog(userId: string, overrides: Partial<ClimberLog> = {}): ClimberLog {
  return {
    uuid: `log-${userId}`,
    userId,
    userDisplayName: userId,
    userAvatarUrl: null,
    climbUuid: 'climb-1',
    angle: 40,
    isMirror: false,
    status: 'send',
    attemptCount: 2,
    quality: null,
    effectiveQuality: null,
    difficulty: null,
    comment: '',
    climbedAt: '2026-06-01T12:00:00Z',
    upvotes: 0,
    userVote: 0,
    commentCount: 0,
    sharedSends: null,
    ...overrides,
  };
}

export type ClimbLogsServer = ReturnType<typeof createClimbLogsServer>;

export function createClimbLogsServer(logs: ClimberLog[]) {
  const server = {
    logs,
    /** Has the `climbLogs` query at all. */
    known: true,
    /** Knows likes, replies and shared sends. */
    social: true,
    /** Requests to refuse, by what they ask for. */
    failing: (_input: ClimbLogsInput): boolean => false,
    inputs: [] as ClimbLogsInput[],
    documents: [] as unknown[],
    request: async (document: unknown, variables: { input: ClimbLogsInput }): Promise<unknown> => {
      if (document !== GET_CLIMB_LOGS && document !== GET_CLIMB_LOGS_WITHOUT_SOCIAL) {
        return { bulkVoteSummaries: [] };
      }
      const { input } = variables;
      server.documents.push(document);
      server.inputs.push(input);
      if (!server.known) {
        throw new Error('Cannot query field "climbLogs" on type "Query".');
      }
      if (!server.social && document === GET_CLIMB_LOGS) {
        throw new Error('Cannot query field "upvotes" on type "ClimbLogItem".');
      }
      if (server.failing(input)) {
        throw new Error('timed out');
      }
      const matching = server.logs.filter(
        (log) =>
          (!input.withNotes || log.comment.trim() !== '') &&
          (!input.sendsOnly || log.status !== 'attempt') &&
          (input.angle == null || log.angle === input.angle) &&
          (!input.likeMe || (log.sharedSends ?? 0) > 0),
      );
      if (input.likeMe) {
        matching.sort((first, second) => (second.sharedSends ?? 0) - (first.sharedSends ?? 0));
        return { climbLogs: { items: matching, cursor: null, hasMore: false, climberCount: null } };
      }
      const from = Number(input.cursor ?? 0);
      const items = matching.slice(from, from + PAGE);
      const hasMore = matching.length > from + PAGE;
      const page = { items, cursor: hasMore ? `${from + PAGE}` : null, hasMore };
      return { climbLogs: server.social ? { ...page, climberCount: matching.length } : page };
    },
  };
  return server;
}
