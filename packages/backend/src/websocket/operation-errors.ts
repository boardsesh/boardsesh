// What the socket answers, logs and reports when an operation fails. Database
// errors are masked the way HTTP does it (graphql/mask-error.ts).

import { GraphQLError, Kind, getOperationAST, locatedError, type ExecutionArgs, type ExecutionResult } from 'graphql';
import type { OperationResult, SubscribePayload } from 'graphql-ws';
import * as Sentry from '@sentry/node';
import { wordsOf, type ErrorWords } from '@boardsesh/db/client/redact-log-values';
import { sanitizeAddressLookupError } from '../graphql/address-lookup-privacy';
import { sanitizeAppleAdsGraphqlError } from '../graphql/apple-ads-token-privacy';
import { sanitizeBoardShareGraphqlError } from '../graphql/board-share-token-privacy';
import { isDatabaseLeakError, maskSocketDatabaseError, shouldMaskDatabaseErrors } from '../graphql/mask-error';
import { isCodeMistake, isOperationFailure } from '../graphql/operation-failure';
import { OperationTooLongError, parseOperation } from '../graphql/query-validation';
import { logger } from '../utils/logger';
import { getPostgresErrorCode } from '../utils/postgres-errors';
import { wasErrorReported } from '../utils/sentry-dedupe';

/** Longest text one logged error keeps. The sender can choose it. */
const MAX_LOGGED_TEXT_LENGTH = 256;

/** A list can fail once per row, and the first few rows say what is wrong. */
const MAX_LOGGED_ERRORS = 5;

/** Enough of a stack to find the line in our own code. */
const MAX_LOGGED_FRAMES = 3;

/** The frames of a stack, which are printed behind the lines of the message. */
function firstFrames({ message = '', stack = '' }: ErrorWords): string[] {
  return stack
    .split('\n')
    .slice(message.split('\n').length)
    .filter((line) => line.startsWith('    at '))
    .slice(0, MAX_LOGGED_FRAMES)
    .map((line) => line.trim().slice(0, MAX_LOGGED_TEXT_LENGTH));
}

/**
 * What a logged GraphQL error keeps: a clipped message, its code, its path and where
 * a mistake in our own code was made. A failed query is found by its statement.
 *
 * The logger only sees these entries. So the values of a failed query are taken out
 * here, where the error says which text is the driver's, and before the cut.
 */
function clipErrorForLog(error: unknown): { message: string; code?: unknown; path?: string; stack?: string[] } {
  const located = error instanceof GraphQLError ? error : undefined;
  const words = error instanceof Error ? wordsOf(error) : undefined;
  const stack = words && isCodeMistake(error) ? firstFrames(words) : undefined;
  return {
    message: (words?.message ?? 'This error could not be printed safely').slice(0, MAX_LOGGED_TEXT_LENGTH),
    code: getPostgresErrorCode(located?.originalError ?? error) ?? located?.extensions.code,
    path: located?.path?.join('.').slice(0, MAX_LOGGED_TEXT_LENGTH),
    ...(stack ? { stack } : {}),
  };
}

/** One line for each failed operation. Entries, not errors: an Error in a log line is reported as well. */
function logFailedOperation(errors: readonly unknown[]): void {
  const unlisted = errors.length - MAX_LOGGED_ERRORS;
  logger.error(
    'GraphQL error:',
    errors.slice(0, MAX_LOGGED_ERRORS).map(clipErrorForLog),
    ...(unlisted > 0 ? [`and ${unlisted} more`] : []),
  );
}

/**
 * A copy of a thrown GraphQL error that is safe for graphql-ws to print. The
 * message is clipped and the source is dropped (its printed excerpt holds the
 * whole line); locations are copied across so the error stays as useful.
 */
export function clipThrownGraphqlError(error: GraphQLError): GraphQLError {
  const clipped = new GraphQLError(error.message.slice(0, MAX_LOGGED_TEXT_LENGTH), {
    extensions: error.extensions,
  });
  Object.defineProperty(clipped, 'locations', { value: error.locations, enumerable: true });
  return clipped;
}

/** graphql-ws makes a new error when a subscription stops part way, and that one names no field. */
function rootFieldName({ query, operationName }: SubscribePayload): string | undefined {
  const rootSelection = getOperationAST(parseOperation(query), operationName)?.selectionSet.selections[0];
  return rootSelection?.kind === Kind.FIELD ? rootSelection.name.value : undefined;
}

function answerError(error: GraphQLError, { query }: SubscribePayload, operationField?: string): GraphQLError {
  if (shouldMaskDatabaseErrors() && isDatabaseLeakError(error)) {
    return maskSocketDatabaseError(error, operationField);
  }
  return sanitizeAddressLookupError(sanitizeBoardShareGraphqlError(sanitizeAppleAdsGraphqlError(error), query), query);
}

/** HTTP answers each error of an AggregateError that a nullable field throws, so the socket does too. */
function splitAggregateError(error: GraphQLError): GraphQLError[] {
  const { nodes, originalError, path } = error;
  return originalError instanceof AggregateError && originalError.errors.length > 0
    ? originalError.errors.map((single: unknown) => locatedError(single, nodes, path))
    : [error];
}

/** What the log keeps of a failure: a database error itself, of any other error what we answered. */
function errorForLog(error: GraphQLError, answer: GraphQLError): GraphQLError {
  return isDatabaseLeakError(error) ? error : answer;
}

function reportOnce(answer: GraphQLError): void {
  if (!wasErrorReported(answer)) {
    Sentry.captureException(answer, { tags: { source: 'graphql-ws' } });
  }
}

/** The answer to a query or mutation, or one delivered value of a subscription. */
function answerResult(result: ExecutionResult, operation: SubscribePayload): ExecutionResult {
  if (!result.errors) {
    return result;
  }
  const errors = result.errors.flatMap(splitAggregateError);
  const answers = errors.map((error) => answerError(error, operation));
  const failures = errors.flatMap((error, index) =>
    isOperationFailure(error) ? [errorForLog(error, answers[index])] : [],
  );
  if (failures.length > 0) {
    logFailedOperation(failures);
  }
  // The mask has reported the database errors.
  answers.filter(isCodeMistake).forEach(reportOnce);
  return { ...result, errors: answers };
}

/** The answer to an operation that was refused, or to a subscription that stopped part way. */
export function answerErrors(errors: readonly GraphQLError[], operation: SubscribePayload): readonly GraphQLError[] {
  // onSubscribe has logged it, and its text is ours.
  if (errors[0] instanceof OperationTooLongError) {
    return errors;
  }
  const operationField = errors.some(isDatabaseLeakError) ? rootFieldName(operation) : undefined;
  const answers = errors.map((error) => answerError(error, operation, operationField));
  logFailedOperation(errors.map((error, index) => errorForLog(error, answers[index])));
  // Only report errors that wrap an internal exception. GraphQLError
  // instances without `originalError` are validation/parse/auth/depth
  // errors triggered by malformed client input — noisy, not actionable. A masked
  // error has none either: the mask reported its cause. An unmasked database
  // error is not reported, as in a result.
  answers.filter((answer) => answer.originalError && !isDatabaseLeakError(answer)).forEach(reportOnce);
  return answers;
}

/** For the types. Without it an iterable passes through `answerResult` as well: it has no `errors`. */
function isSingleResult(result: OperationResult): result is ExecutionResult {
  return !(Symbol.asyncIterator in result) && !(result instanceof Promise);
}

/** What `onOperation` has answered. graphql-ws gives it to `onNext` as well. */
const answeredResults = new WeakSet<ExecutionResult>();

function answerOperation(result: ExecutionResult, operation: SubscribePayload): ExecutionResult {
  const answer = answerResult(result, operation);
  answeredResults.add(answer);
  return answer;
}

/**
 * The graphql-ws hooks for what an operation answers. `onOperation` gets the
 * answer to a query or mutation, also when the client has left or no longer waits
 * for it, so each failure is logged and reported. `onNext` gets the values of a
 * subscription, and once more an answer that comes from `onOperation`.
 */
export const operationAnswerHooks = {
  onOperation: (_ctx: unknown, _id: string, payload: SubscribePayload, _args: ExecutionArgs, result: OperationResult) =>
    isSingleResult(result) ? answerOperation(result, payload) : undefined,
  onNext: (_ctx: unknown, _id: string, payload: SubscribePayload, _args: ExecutionArgs, result: ExecutionResult) =>
    answeredResults.has(result) ? result : answerResult(result, payload),
  onError: (_ctx: unknown, _id: string, payload: SubscribePayload, errors: readonly GraphQLError[]) =>
    answerErrors(errors, payload),
};

/** graphql-ws closes the socket with the message of what a hook throws, so that is masked too. */
export function withMaskedThrow<Args extends unknown[], Answer>(
  hook: (...args: Args) => Promise<Answer>,
): (...args: Args) => Promise<Answer> {
  return async (...args) => {
    try {
      return await hook(...args);
    } catch (error) {
      if (!shouldMaskDatabaseErrors() || !isDatabaseLeakError(error)) {
        throw error;
      }
      logFailedOperation([error]);
      throw maskSocketDatabaseError(error);
    }
  };
}
