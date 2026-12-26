// Which errors of an operation are a failure on our side. HTTP (yoga.ts) and the
// socket (websocket/operation-errors.ts) log and report these once. Every other
// error is an answer to the caller: a refusal, a limit, a field to correct.

import { GraphQLError } from 'graphql';
import { isDatabaseLeakError } from './mask-error';

/**
 * What the language throws by itself. Resolvers refuse a request with a plain
 * `Error` or a class of their own, so neither says that our code is wrong.
 */
const LANGUAGE_ERRORS = [TypeError, RangeError, ReferenceError, SyntaxError, URIError];

/**
 * A mistake in our own code, such as reading a field of a row that is not there.
 * What a field throws arrives inside a GraphQL error. A bare error comes from the
 * request itself: variables that are not JSON are a `SyntaxError`. It also comes from
 * building the context of a request, and yoga.ts logs and reports that one there.
 */
export function isCodeMistake(error: unknown): boolean {
  return (
    error instanceof GraphQLError &&
    LANGUAGE_ERRORS.some((languageError) => error.originalError instanceof languageError)
  );
}

/** A failed database query, or a mistake in our own code. */
export function isOperationFailure(error: unknown): boolean {
  return isDatabaseLeakError(error) || isCodeMistake(error);
}
