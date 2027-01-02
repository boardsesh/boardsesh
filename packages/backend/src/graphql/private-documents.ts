import type { GraphQLError } from 'graphql';
import type { Plugin } from 'graphql-yoga';
import {
  addressLookupPrivacyPlugin,
  isAddressLookupDocument,
  sanitizeAddressLookupError,
  sanitizeAddressLookupLogArgument,
} from './address-lookup-privacy';
import {
  appleAdsTokenPrivacyPlugin,
  sanitizeAppleAdsGraphqlError,
  sanitizeAppleAdsLogArgument,
} from './apple-ads-token-privacy';
import {
  boardShareTokenPrivacyPlugin,
  isBoardShareTokenDocument,
  sanitizeBoardShareGraphqlError,
  sanitizeBoardShareLogArgument,
} from './board-share-token-privacy';
import {
  guestWifiPrivacyPlugin,
  isGuestWifiDocument,
  sanitizeGuestWifiError,
  sanitizeGuestWifiLogArgument,
} from './guest-wifi-privacy';

// Operations whose inputs must never come back in an error or a log line. Each has a module of its
// own; this is the one list that HTTP (yoga.ts) and the socket (websocket/) both go through.

/** An error without what the document or its variables hold. Errors of every other operation pass as they are. */
export function sanitizePrivateDocumentError(error: GraphQLError, document?: string): GraphQLError {
  const withoutTokens = sanitizeBoardShareGraphqlError(sanitizeAppleAdsGraphqlError(error), document);
  return sanitizeGuestWifiError(sanitizeAddressLookupError(withoutTokens, document), document);
}

/** Documents the socket must answer itself when they can't be parsed: graphql-ws would print them. */
export function isPrivateDocument(document: string): boolean {
  return isAddressLookupDocument(document) || isBoardShareTokenDocument(document) || isGuestWifiDocument(document);
}

export function sanitizePrivateLogArgument(argument: unknown): unknown {
  const withoutTokens = sanitizeBoardShareLogArgument(sanitizeAppleAdsLogArgument(argument));
  return sanitizeGuestWifiLogArgument(sanitizeAddressLookupLogArgument(withoutTokens));
}

export function privateDocumentPlugins(): Plugin[] {
  return [
    appleAdsTokenPrivacyPlugin(),
    boardShareTokenPrivacyPlugin(),
    addressLookupPrivacyPlugin(),
    guestWifiPrivacyPlugin(),
  ];
}
