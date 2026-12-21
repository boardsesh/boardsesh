import { DrizzleQueryError } from 'drizzle-orm';
import { getPostgresErrorCode } from '../utils/postgres-errors';
import { CurrentStoreFoundationError } from '../auth/current-store/foundation-context';

const nativeAuthDriverCodes = new Set([
  'CONNECT_TIMEOUT',
  'CONNECTION_CLOSED',
  'CONNECTION_ENDED',
  'CONNECTION_DESTROYED',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ETIMEDOUT',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
]);

export function isNativeAuthInfrastructureFailure(error: unknown): boolean {
  const code = getPostgresErrorCode(error);
  return (
    error instanceof CurrentStoreFoundationError ||
    error instanceof DrizzleQueryError ||
    (code !== undefined && (/^[0-9A-Z]{5}$/.test(code) || nativeAuthDriverCodes.has(code)))
  );
}
