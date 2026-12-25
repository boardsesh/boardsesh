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
// The end of graphql-js's line about a variable. The value stands before it, and a quote in a text of ours is escaped
// there, so what matches here was written by graphql-js and holds names from the schema only. The value of an enum is
// repeated without that, but the app sends those from a list of its own.
const REFUSED_FIELD =
  /; (Field "\w+" (?:is not defined by type "\w+"|of required type "[\w[\]!]+" was not provided))\.(?: Did you mean [\w", ]+\?)?$/;
const REFUSED_PLACE = / at "([\w.[\]]+)"; /;
const MISSING_VARIABLE =
  /^Variable "\$\w+" of (?:required|non-null) type "[\w[\]!]+" (?:was not provided|must not be null)\.$/;
// Its lines about a document that asks for something the server doesn't have, up to where it starts to guess.
const UNKNOWN_IN_DOCUMENT = [
  /^Cannot query field "\w+" on type "\w+"\./,
  /^Unknown type "\w+"\./,
  /^Unknown argument "\w+" on field "\w+\.\w+"\./,
  /^Field "\w+" argument "\w+" of type "[\w[\]!]+" is required, but it was not provided\./,
  /^Field "\w+" of type "[\w[\]!]+" must have a selection of subfields\./,
  /^Field "\w+" must not have a selection since type "[\w[\]!]+" has no subfields\./,
  /^Variable "\$\w+" of type "[\w[\]!]+" used in position expecting type "[\w[\]!]+"\./,
];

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

/** The words of graphql-js itself, without a value. Null for anybody else's. */
function wordsAboutTheSchema(words: string): string | null {
  const [line] = words.split('\n');
  const refusal = line.startsWith('Variable "$') ? withoutRefusedValue(line) : line;
  if (refusal !== line || MISSING_VARIABLE.test(line)) {
    return refusal;
  }
  return UNKNOWN_IN_DOCUMENT.map((known) => known.exec(line)?.[0]).find(Boolean) ?? null;
}

function reasonOf(error: object, status: unknown): string {
  const answers = getGraphqlErrors(error);
  const code = answers.map((answer) => answer.extensions?.code).find((candidate) => candidate != null);
  if (typeof code === 'string' || typeof code === 'number') {
    return String(code);
  }
  // What an app and a server of different ages do to each other often has no code: a variable never has one, and a
  // document only gets one from Yoga, which answers over HTTP and not over the websocket.
  const words = answers[0]?.message;
  const known = typeof words === 'string' ? wordsAboutTheSchema(words) : null;
  return known ?? (typeof status === 'number' ? `status ${status}` : 'no code');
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
