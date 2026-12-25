import { logger } from '../utils/logger';

/** How large a GraphQL request may be. HTTP and the socket share these numbers. */

/** Set it to a whole number of MiB to take larger requests. Read once, at startup. */
const MAX_REQUEST_SIZE_ENV = 'GRAPHQL_MAX_REQUEST_MIB';
const BYTES_PER_MIB = 1024 * 1024;
// Fits the largest requests our apps send: a full crew queue, a full spray wall.
const DEFAULT_MAX_REQUEST_MIB = 16;
const HIGHEST_MAX_REQUEST_MIB = 100;

/** The variable can only raise the limit, so a typo never refuses what an app sends. */
export function readMaxRequestBytes(configured: string | undefined): number {
  const trimmed = configured?.trim() ?? '';
  const mebibytes = /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
  if (mebibytes >= DEFAULT_MAX_REQUEST_MIB && mebibytes <= HIGHEST_MAX_REQUEST_MIB) {
    return mebibytes * BYTES_PER_MIB;
  }
  if (trimmed !== '') {
    logger.warn(`[GraphQL] Ignoring invalid ${MAX_REQUEST_SIZE_ENV}; using ${DEFAULT_MAX_REQUEST_MIB}`, {
      allowed: `${DEFAULT_MAX_REQUEST_MIB} to ${HIGHEST_MAX_REQUEST_MIB}`,
    });
  }
  return DEFAULT_MAX_REQUEST_MIB * BYTES_PER_MIB;
}

/** Largest HTTP body or socket message, in bytes. */
export const MAX_REQUEST_BYTES = readMaxRequestBytes(process.env[MAX_REQUEST_SIZE_ENV]);

/** Most tokens in an operation's text. Our largest operation has fewer than 300. */
export const MAX_OPERATION_TOKENS = 1_000;

/** Longest operation text, in characters. Our longest is under 4,000. */
export const MAX_OPERATION_CHARACTERS = 20_000;

/** Most lines in an operation's text. Our longest has about 250. */
export const MAX_OPERATION_LINES = 1_000;
