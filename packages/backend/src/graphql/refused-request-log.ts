import type { ClientUsageTransport } from '../services/client-usage';
import { logger } from '../utils/logger';

export const REFUSED_REQUEST_LOG_WINDOW_MS = 60_000;

export type RefusedRequest = {
  transport: ClientUsageTransport;
  /** What was counted. */
  unit: 'bytes' | 'tokens' | 'characters' | 'lines';
  /** Left out when counting stopped at the limit. */
  size?: number;
  limit: number;
  /** The client's name and version, or `unknown`. */
  client: string;
};

/** Refusals counted since the line that opened each window. */
const openWindows = new Map<string, number>();

/**
 * Logs a request that was over a size limit. The first of its kind gets a line
 * straight away and the rest of that minute is one total, so there are at most
 * two lines a minute for each transport and unit. Never the request itself.
 */
export function logRefusedRequest(refused: RefusedRequest): void {
  const { transport, unit, limit } = refused;
  const windowKey = `${transport}:${unit}`;
  const refusedInWindow = openWindows.get(windowKey);
  if (refusedInWindow !== undefined) {
    openWindows.set(windowKey, refusedInWindow + 1);
    return;
  }
  openWindows.set(windowKey, 0);
  setTimeout(() => {
    const more = openWindows.get(windowKey) ?? 0;
    openWindows.delete(windowKey);
    if (more > 0) {
      logger.warn('[GraphQL] More requests over the size limit', { transport, unit, limit, more });
    }
  }, REFUSED_REQUEST_LOG_WINDOW_MS).unref();
  logger.warn('[GraphQL] Request over the size limit', refused);
}
