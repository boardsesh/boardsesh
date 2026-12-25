import { costLimitRule } from '@escape.tech/graphql-armor-cost-limit';
import { maxDepthRule } from '@escape.tech/graphql-armor-max-depth';
import { CLIENT_IDENTITY_HEADER, UNKNOWN_CLIENT } from '@boardsesh/shared-schema/client-identity';
import {
  GraphQLError,
  MaxIntrospectionDepthRule,
  OverlappingFieldsCanBeMergedRule,
  parse,
  specifiedRules,
  validate,
  type Source,
  type ValidationContext,
  type ValidationRule,
} from 'graphql';
import type { Plugin } from 'graphql-yoga';
import { resolveClientIdentity } from '../services/client-usage';
import { introspectionCostError } from './introspection-cost';
import { introspectionDepthRule } from './introspection-depth-rule';
import { documentForMergeRule } from './merge-rule-document';
import { logRefusedRequest, type RefusedRequest } from './refused-request-log';
import { MAX_OPERATION_CHARACTERS, MAX_OPERATION_LINES, MAX_OPERATION_TOKENS } from './request-limits';
import { conflictingFields, firstNodes, shortErrors, withoutLocations } from './validation-errors';

/** Most conflicts an answer names. */
const MAX_CONFLICTS = 10;

function reportLimitError(context: ValidationContext | null, error: GraphQLError): void {
  if (!context) {
    throw error;
  }
  context.reportError(error);
}

// Keep HTTP and WebSocket operations on the same limits, including documents
// that reach nested fields through fragments. Report errors through GraphQL's
// normal validation path so WebSocket failures do not close the connection or
// bypass the existing credential-redaction hooks.
export const operationLimitRules: readonly ValidationRule[] = [
  maxDepthRule({
    n: 10,
    propagateOnRejection: false,
    onReject: [reportLimitError],
  }),
  costLimitRule({
    maxCost: 5000,
    propagateOnRejection: false,
    onReject: [reportLimitError],
  }),
];

type Parse = typeof parse;
type Validate = typeof validate;

/** By name, because `graphqlRule` can come from another copy of graphql-js than the engine's rules do. */
function isRule(rule: ValidationRule, graphqlRule: ValidationRule): boolean {
  return rule === graphqlRule || rule.name === graphqlRule.name;
}

/**
 * `engineValidate` with the operation limits. The cost of an introspection is checked when
 * nothing else is wrong, and the merge rule runs after that.
 *
 * It uses the engine's function and the engine's own merge rule: graphql-js refuses a schema
 * that another copy of it made, and the web's proofs load a second one.
 */
function validateWithLimits(engineValidate: Validate): Validate {
  return (schema, document, rules = specifiedRules, options, typeInfo) => {
    const mergeRule = rules.find((rule) => isRule(rule, OverlappingFieldsCanBeMergedRule));
    const otherRules = rules
      .filter((rule) => !isRule(rule, OverlappingFieldsCanBeMergedRule))
      .map((rule) => (isRule(rule, MaxIntrospectionDepthRule) ? introspectionDepthRule : rule));
    const copy = withoutLocations(document);
    const errors = engineValidate(schema, copy, [...otherRules, ...operationLimitRules], options, typeInfo);
    if (errors.length > 0) {
      return shortErrors(errors, firstNodes);
    }
    // These two need an otherwise valid document.
    const costError = introspectionCostError(schema, document);
    if (costError || !mergeRule) {
      return costError ? [costError] : [];
    }
    const conflictOptions = { ...options, maxErrors: MAX_CONFLICTS };
    const conflicts = engineValidate(schema, documentForMergeRule(copy), [mergeRule], conflictOptions, typeInfo);
    // graphql-js adds one more, which says that it stopped there.
    return shortErrors(conflicts.slice(0, MAX_CONFLICTS), conflictingFields);
  };
}

export const validateOperation = validateWithLimits(validate);

/** The operation's text is over a limit. The message holds nothing of the text itself. */
export class OperationTooLongError extends GraphQLError {
  constructor(readonly reached: Pick<RefusedRequest, 'unit' | 'size' | 'limit'>) {
    super(`The operation is too long: the limit is ${reached.limit} ${reached.unit}`, {
      extensions: { code: 'GRAPHQL_VALIDATION_FAILED' },
    });
  }
}

function checkOperationLength(source: string | Source): void {
  const text = typeof source === 'string' ? source : source.body;
  if (text.length > MAX_OPERATION_CHARACTERS) {
    throw new OperationTooLongError({ unit: 'characters', size: text.length, limit: MAX_OPERATION_CHARACTERS });
  }
  const lines = text.split(/\r\n|[\n\r]/).length;
  if (lines > MAX_OPERATION_LINES) {
    throw new OperationTooLongError({ unit: 'lines', size: lines, limit: MAX_OPERATION_LINES });
  }
}

/** graphql-js tells this error from other syntax errors only by its text. */
function isTokenLimitError(error: unknown): boolean {
  return error instanceof Error && error.message.endsWith(' tokens. Parsing aborted.');
}

/** `engineParse` with the limits on an operation's text. */
function parseWithLimits(engineParse: Parse): Parse {
  return (source, options) => {
    checkOperationLength(source);
    try {
      return engineParse(source, { ...options, maxTokens: MAX_OPERATION_TOKENS });
    } catch (error) {
      throw isTokenLimitError(error)
        ? new OperationTooLongError({ unit: 'tokens', limit: MAX_OPERATION_TOKENS })
        : error;
    }
  };
}

export const parseOperation = parseWithLimits(parse);

export function operationLimitsPlugin(): Plugin {
  return {
    onParse({ params, parseFn, setParseFn }) {
      // Before Yoga's parse cache, which then never holds text over this limit.
      checkOperationLength(params.source);
      setParseFn(parseWithLimits(parseFn));
    },
    onValidate({ validateFn, setValidationFn }) {
      setValidationFn(validateWithLimits(validateFn));
    },
    // Logged with the answer: Yoga parses a text once and repeats the error after that.
    onExecutionResult({ request, result }) {
      const error = result && 'errors' in result ? result.errors?.[0] : undefined;
      if (error instanceof OperationTooLongError) {
        const { clientIdentityRaw } = resolveClientIdentity(request.headers.get(CLIENT_IDENTITY_HEADER));
        logRefusedRequest({ transport: 'http', client: clientIdentityRaw ?? UNKNOWN_CLIENT, ...error.reached });
      }
    },
  };
}
