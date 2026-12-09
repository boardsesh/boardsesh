import { GraphQLError } from 'graphql';
import { ZodError } from 'zod';
import * as Sentry from '@sentry/node';
import { isDatabaseLeakError, maskDatabaseError } from '../../graphql/mask-error';
import { logger } from '../../utils/logger';
import { markErrorReported, wasErrorReported } from '../../utils/sentry-dedupe';

export function recordGymMcpToolResult(
  tool: string,
  status: 'success' | 'error',
  startedAt: number,
  code?: string,
): void {
  logger.info('Gym MCP tool completed', { tool, status, code, durationMs: Math.round(performance.now() - startedAt) });
}

export function gymMcpToolFailure(error: unknown, tool?: string, startedAt?: number) {
  const resolveCode = () => {
    if (error instanceof ZodError) {
      return 'BAD_USER_INPUT' as const;
    }
    if (error instanceof GraphQLError && typeof error.extensions.code === 'string') {
      return error.extensions.code;
    }
    return 'INTERNAL_SERVER_ERROR' as const;
  };
  const code = resolveCode();
  if (code === 'INTERNAL_SERVER_ERROR' && !wasErrorReported(error)) {
    if (isDatabaseLeakError(error)) {
      // Receipt and authorization failures happen outside graphql(). Report the
      // driver cause, not Drizzle's wrapper containing SQL and bound arguments.
      maskDatabaseError(error);
    } else {
      Sentry.captureException(error, { tags: { source: 'gym-mcp', tool: tool ?? 'unknown' } });
    }
    markErrorReported(error);
    const original = error instanceof GraphQLError ? (error.originalError ?? error) : error;
    const resolveErrorType = () => {
      if (original instanceof TypeError) {
        return 'TypeError' as const;
      }
      if (original instanceof ReferenceError) {
        return 'ReferenceError' as const;
      }
      if (original instanceof RangeError) {
        return 'RangeError' as const;
      }
      if (original instanceof Error) {
        return 'Error' as const;
      }
      return 'unknown' as const;
    };
    const errorType = resolveErrorType();
    logger.warn('Gym MCP internal failure', { tool, errorType });
  }
  const resolveMessage = () => {
    if (error instanceof ZodError) {
      return 'Check the tool arguments and try again.' as const;
    }
    if (error instanceof Error && !isDatabaseLeakError(error) && code !== 'INTERNAL_SERVER_ERROR') {
      return error.message;
    }
    return 'The gym action could not be completed. Try again.' as const;
  };
  const message = resolveMessage();
  if (tool !== undefined && startedAt !== undefined) {
    recordGymMcpToolResult(tool, 'error', startedAt, code);
  }
  return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify({ error: { code, message } }) }] };
}
