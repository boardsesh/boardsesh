import {
  getGraphqlErrors,
  isGraphqlValidationFailedError,
  readGraphqlValidationFailedMessage,
} from './extract-error-message';
import { readGraphqlOperationName } from './request-diagnostics';

/**
 * A failed request as error tracking may see it: which operation, and the server's code or HTTP status. Nothing of
 * what was sent, and none of the server's own words either, because a refusal often repeats its input.
 */
export type RequestFailure = {
  message: string;
  /** One Sentry issue per operation and reason. All of them throw from the same line of the client. */
  fingerprint: string[];
};

const REFUSED_VALUE = '" got invalid value ';
// The end of graphql-js's line about a variable. A value stands before it with its own quotes escaped, so what
// matches here was written by graphql-js, and holds names from the schema only.
const REFUSED_FIELD =
  /; (Field "\w+" (?:is not defined by type "\w+"|of required type "[\w[\]!]+" was not provided))\.(?: Did you mean [\w", ]+\?)?$/;
const REFUSED_PLACE = / at "([\w.[\]]+)"; /;
const MISSING_VARIABLE =
  /^Variable "\$\w+" of (?:required|non-null) type "[\w[\]!]+" (?:was not provided|must not be null)\.$/;

/** `Variable "$input" got invalid value {…}; …` without the value. Any other text comes back as it is. */
export function withoutRefusedValue(text: string): string {
  if (!text.includes(REFUSED_VALUE)) {
    return text;
  }
  return text.replace(/(Variable "\$\w+") got invalid value ([^\n]*)/g, (_line, variable: string, rest: string) => {
    const place = REFUSED_PLACE.exec(rest)?.[1].replace(/\[\d+\]/g, '[]');
    const field = REFUSED_FIELD.exec(rest)?.[1];
    return `${variable} got an invalid value${place ? ` at "${place}"` : ''}${field ? `: ${field}` : ''}`;
  });
}

function reasonOf(error: object, status: unknown): string {
  const answers = getGraphqlErrors(error);
  const code = answers.map((answer) => answer.extensions?.code).find((candidate) => candidate != null);
  if (typeof code === 'string' || typeof code === 'number') {
    return String(code);
  }
  // GraphQL refuses a variable without a code, which is what an app and a server of different ages do to each other.
  const words = answers[0]?.message;
  if (typeof words === 'string' && words.startsWith('Variable "$')) {
    const [line] = words.split('\n');
    const refusal = withoutRefusedValue(line);
    if (refusal !== line || MISSING_VARIABLE.test(line)) {
      return refusal;
    }
  }
  return typeof status === 'number' ? `status ${status}` : 'no code';
}

/** Reads graphql-request's `ClientError` and the websocket's `GraphQLOperationError`. Null for anything else. */
export function readRequestFailure(error: unknown): RequestFailure | null {
  if (typeof error !== 'object' || error === null) {
    return null;
  }
  const { response, request, graphqlErrors, operationName } = error as Record<string, unknown>;
  const isHttp = typeof response === 'object' && response !== null;
  if (!isHttp && !Array.isArray(graphqlErrors)) {
    return null;
  }
  const operation =
    typeof operationName === 'string'
      ? operationName
      : readGraphqlOperationName((request as { query?: unknown } | undefined)?.query);
  const named = `GraphQL ${operation ?? 'request'} failed`;
  // Yoga gives this code to what is wrong with the document only, never with a variable, and our documents are
  // constants. So the message names a field of the schema and can hold no value (#5370).
  if (isGraphqlValidationFailedError(error)) {
    const message = readGraphqlValidationFailedMessage(error);
    return {
      message: `${named}: GRAPHQL_VALIDATION_FAILED: ${message}`,
      fingerprint: ['graphql-validation-failed', message],
    };
  }
  const why = reasonOf(error, isHttp ? (response as { status?: unknown }).status : undefined);
  return { message: `${named}: ${why}`, fingerprint: ['graphql-request-failed', operation ?? 'unknown', why] };
}
