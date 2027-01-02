import { GraphQLError, type ExecutionResult } from 'graphql';
import type { Plugin } from 'graphql-yoga';
import { safeExtensions } from './board-share-token-privacy';

/** One sends a gym's Wi-Fi password, the other what a phone hears and where it is. */
const PRIVATE_FIELDS = ['saveGymGuestWifi', 'revealGymGuestWifiPassword'] as const;

export function isGuestWifiDocument(document: string): boolean {
  return PRIVATE_FIELDS.some((field) => document.includes(field));
}

/**
 * Said by one of our resolvers: it ran, so there is a path, and it gave a code. GraphQL also locates
 * its own errors about an argument it can't read while a field runs, and those print the argument.
 */
function isOwnAnswer({ path, originalError, extensions }: GraphQLError): boolean {
  const thrown = originalError instanceof GraphQLError ? originalError.extensions : extensions;
  return path !== undefined && (thrown.code !== undefined || !(originalError instanceof GraphQLError));
}

/**
 * GraphQL echoes what it can't parse, validate or coerce, and an error keeps the whole document on its
 * nodes. Both can hold the password, so an error of a document that names one of the two fields keeps
 * only its code, unless a resolver said it. What a resolver says never repeats an input
 * (`gym-guest-wifi/network.ts`, `withoutQueryValues`), and it leaves without the document.
 */
export function sanitizeGuestWifiError(error: GraphQLError, document?: string): GraphQLError {
  const sources = [document, error.source?.body, ...(error.nodes ?? []).map((node) => node.loc?.source.body)];
  if (!sources.some((source) => source !== undefined && isGuestWifiDocument(source))) {
    return error;
  }
  if (isOwnAnswer(error)) {
    const { message, path, originalError, extensions } = error;
    // A mistake in our own code stays reportable through `originalError`; a GraphQL one holds nodes as well.
    return new GraphQLError(message, {
      path,
      extensions,
      originalError: originalError instanceof GraphQLError ? undefined : originalError,
    });
  }
  return new GraphQLError('Wi-Fi request could not be processed', { extensions: safeExtensions(error.extensions) });
}

export function sanitizeGuestWifiLogArgument(argument: unknown): unknown {
  if (argument instanceof GraphQLError) {
    return sanitizeGuestWifiError(argument);
  }
  if (Array.isArray(argument)) {
    return argument.map(sanitizeGuestWifiLogArgument);
  }
  return argument;
}

function sanitizeResult(result: ExecutionResult): ExecutionResult {
  return result.errors ? { ...result, errors: result.errors.map((error) => sanitizeGuestWifiError(error)) } : result;
}

/** HTTP parse and coercion failures happen before any resolver can mask them. */
export function guestWifiPrivacyPlugin(): Plugin {
  return {
    onResultProcess: ({ result, setResult }) => {
      if (Symbol.asyncIterator in result) {
        return;
      }
      setResult(Array.isArray(result) ? result.map(sanitizeResult) : sanitizeResult(result));
    },
  };
}
