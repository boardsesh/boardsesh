import { cleanupNativeRefreshRows } from '../auth/authority/native-refresh-retention';
import { pruneAccountEmailRequests } from '../auth/account-email/history';
import { db } from '../db/client';
import { logger } from '../utils/logger';

// ---------------------------------------------------------------------------
// Periodic cleanup of expired / revoked refresh tokens
// ---------------------------------------------------------------------------

/** How often to run the cleanup (every 6 hours). */
const REFRESH_TOKEN_CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** Revoked tokens older than this are deleted (7 days). */
const REVOKED_TOKEN_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

let refreshTokenCleanupHandle: ReturnType<typeof setInterval> | null = null;

async function runRefreshTokenCleanup(): Promise<void> {
  try {
    const removedCount = await cleanupNativeRefreshRows(db);
    if (removedCount > 0) {
      logger.info(`[NativeAuth Cleanup] Removed ${String(removedCount)} expired/revoked refresh token(s)`);
    }
  } catch {
    logger.error('[NativeAuth Cleanup] Failed to remove expired refresh tokens', { code: 'REFRESH_CLEANUP_FAILED' });
  }
  try {
    await pruneAccountEmailRequests(db);
  } catch {
    logger.error('[NativeAuth Cleanup] Could not remove expired email requests', { code: 'EMAIL_CLEANUP_FAILED' });
  }
}

/** Start the periodic refresh token cleanup loop. */
export function startRefreshTokenCleanup(): void {
  if (refreshTokenCleanupHandle !== null) {
    return;
  }
  logger.info(
    `[NativeAuth Cleanup] Started (interval=${String(REFRESH_TOKEN_CLEANUP_INTERVAL_MS)}ms, ` +
      `revokedRetention=${String(REVOKED_TOKEN_RETENTION_MS / (24 * 60 * 60 * 1000))}d)`,
  );

  // Run once shortly after startup, then on the regular interval.
  const initialDelay = setTimeout(() => {
    runRefreshTokenCleanup().catch(() => {
      logger.error('[NativeAuth Cleanup] Initial tick failed', { code: 'REFRESH_CLEANUP_INITIAL_FAILED' });
    });
  }, 60 * 1000);
  if (typeof initialDelay.unref === 'function') {
    initialDelay.unref();
  }

  refreshTokenCleanupHandle = setInterval(() => {
    runRefreshTokenCleanup().catch(() => {
      logger.error('[NativeAuth Cleanup] Tick failed', { code: 'REFRESH_CLEANUP_TICK_FAILED' });
    });
  }, REFRESH_TOKEN_CLEANUP_INTERVAL_MS);

  if (typeof refreshTokenCleanupHandle.unref === 'function') {
    refreshTokenCleanupHandle.unref();
  }
}

export function stopRefreshTokenCleanup(): void {
  if (refreshTokenCleanupHandle === null) {
    return;
  }
  clearInterval(refreshTokenCleanupHandle);
  refreshTokenCleanupHandle = null;
  logger.info('[NativeAuth Cleanup] Stopped');
}

/** Run the refresh token cleanup tick directly. Test-only. */
export async function __runRefreshTokenCleanupForTests(): Promise<void> {
  await runRefreshTokenCleanup();
}
