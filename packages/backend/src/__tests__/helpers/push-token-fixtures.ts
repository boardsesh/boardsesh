import type { ConnectionContext } from '@boardsesh/shared-schema';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export const VALID_TOKEN = 'a'.repeat(64); // 64 hex chars
export const INVALID_TOKEN = 'not-a-real-hex-token';
export const SESSION_ID = 'session-test-1';
export const OTHER_SESSION_ID = 'session-test-2';
export const USER_ID = 'user-test-1';

export function authedCtx(userId = USER_ID): ConnectionContext {
  return {
    connectionId: `http-${userId}`,
    sessionId: undefined,
    userId,
    isAuthenticated: true,
  };
}

export function anonCtx(): ConnectionContext {
  return {
    connectionId: 'http-anon-1',
    sessionId: undefined,
    userId: undefined,
    isAuthenticated: false,
  };
}
