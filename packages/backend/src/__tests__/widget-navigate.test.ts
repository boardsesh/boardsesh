/**
 * Tests for the widget-navigate REST handler.
 *
 * Sessions are always-live: any authenticated session member may navigate the
 * wall — there is no driver gate. The Live Activity token proves session
 * membership (a row in activity_push_tokens bound to the sessionId).
 *
 * Verifies:
 * - Missing Authorization header → 401.
 * - Bearer token not registered for sessionId → 401.
 * - Bearer token bound to a different session → 410.
 * - Bearer token registered for sessionId → 200.
 * - A legacy anonymous token can navigate a public session, never a private one.
 * - A revoked resource grant denies access even with durable membership.
 * - Per-session rate limit returns 429 after burst exhausted.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vite-plus/test';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { EventEmitter } from 'node:events';
import {
  activityPushTokens,
  boardSessionParticipants,
  boardSessions,
  resourceGrants,
  resourcePrivacy,
} from '@boardsesh/db/schema';

// setup.ts loads privacy.ts through roomManager before these DB mocks exist.
// Reload that graph so the real policy service uses this file's fixture rows.
vi.hoisted(() => vi.resetModules());

// ---------------------------------------------------------------------------
// Mocks (must be hoisted before importing the handler)
// ---------------------------------------------------------------------------

// The handler now looks up `(token,)` (not `(token, sessionId)`) so the
// returned row's `sessionId` can distinguish "no row at all → 401" from
// "row exists but bound to a different session → 410". The mock returns
// `{sessionId}` rows accordingly.
type MockQueueState = {
  queue: Array<{ uuid: string; climb: { uuid: string } }>;
  currentClimbQueueItem: { uuid: string; climb: { uuid: string } } | null;
  historyCount?: number;
};

const tokenLookupRows = vi.fn<() => Array<{ sessionId: string; userId: string | null }>>(() => []);
// Durable board_session_participants lookup used by the widget-session guard.
// Default: caller is a participant (non-empty). Separate from tokenLookupRows
// so a test can simulate "token row exists but user isn't a participant".
const participantRows = vi.fn<() => Array<{ sessionId: string }>>(() => [{ sessionId: 'participant-row' }]);
// The resource policy reads a real-shaped session independently of the token.
const privacySessionRows = vi.fn(() => [
  { id: 'session-widget-test', createdByUserId: 'session-host', isPublic: true, boardPath: 'kilter/1/1/1/40' },
]);
const resourceGrantRows = vi.fn<() => Array<{ status: 'approved' | 'revoked' }>>(() => []);
// The session's explicit audience, when it has one. Default: legacy row only.
const resourcePrivacyRows = vi.fn<() => Array<{ audience: string }>>(() => []);
// Durable session row used by the guard's ended-session check. Default active.
const getSessionByIdMock = vi.fn<() => Promise<{ status: string; endedAt: Date | null } | null>>(async () => ({
  status: 'active',
  endedAt: null,
}));
const trackLiveActivityWidgetNavigationMock = vi.fn();
const trackLiveActivityWidgetNavigationAttributionGapMock = vi.fn();
const getQueueStateMock = vi.fn<() => Promise<MockQueueState>>(async () => ({
  queue: [
    { uuid: 'q1', climb: { uuid: 'c1' } },
    { uuid: 'q2', climb: { uuid: 'c2' } },
  ],
  currentClimbQueueItem: { uuid: 'q1', climb: { uuid: 'c1' } },
}));

vi.mock('../db/client', () => {
  function makeChain() {
    const chain: Record<string, unknown> = {};
    let table: unknown = null;
    chain.from = vi.fn((from: unknown) => {
      table = from;
      return chain;
    });
    chain.where = vi.fn(() => chain);
    // The auth lookup hits activity_push_tokens; the guard's membership lookup
    // hits board_session_participants. Route each to its own mock.
    chain.limit = vi.fn(async (_n: number) => {
      if (table === activityPushTokens) {
        return tokenLookupRows();
      }
      if (table === boardSessionParticipants) {
        return participantRows();
      }
      if (table === boardSessions) {
        return privacySessionRows();
      }
      if (table === resourceGrants) {
        return resourceGrantRows();
      }
      if (table === resourcePrivacy) {
        return resourcePrivacyRows();
      }
      // No resource override or approved-follow relationship in these fixtures.
      return [];
    });
    return chain;
  }
  return {
    db: {
      select: vi.fn(() => makeChain()),
    },
  };
});

vi.mock('../handlers/cors', () => ({
  applyCorsHeaders: vi.fn(() => true),
}));

vi.mock('../services/room-manager', () => ({
  roomManager: {
    getQueueState: getQueueStateMock,
    getSessionById: getSessionByIdMock,
  },
}));

vi.mock('../services/analytics/live-activity', () => ({
  trackLiveActivityWidgetNavigation: trackLiveActivityWidgetNavigationMock,
  trackLiveActivityWidgetNavigationAttributionGap: trackLiveActivityWidgetNavigationAttributionGapMock,
}));

vi.mock('../pubsub/index', () => ({
  pubsub: {},
}));

// Typed to match `navigateToQueueItem`'s actual signature so a future change
// to the return shape (e.g. adding fields, switching to a discriminated union)
// surfaces here as a type error instead of slipping through a `true`/truthy
// coincidence.
type NavigateToQueueItem = typeof import('../services/queue-navigation').navigateToQueueItem;
type NavigateToQueueItemResult = Awaited<ReturnType<NavigateToQueueItem>>;

const mockNavigate = vi.fn<NavigateToQueueItem>(
  async (_sessionId, _targetIndex, _roomManager, _pubsub, _clientId, _correlationId) =>
    ({
      item: { uuid: 'q1', climb: { uuid: 'c1' } },
      sequence: 1,
    }) as NonNullable<NavigateToQueueItemResult>,
);
vi.mock('../services/queue-navigation', () => ({
  navigateToQueueItem: (...args: Parameters<NavigateToQueueItem>) => mockNavigate(...args),
}));

const { handleWidgetNavigate, __resetWidgetRateLimitForTests } = await import('../handlers/widget-navigate');
const { sessionParticipantId } = await import('../services/board-session-privacy');
const { roomManager: mockedRoomManager } = await import('../services/room-manager');
const { pubsub: mockedPubsub } = await import('../pubsub/index');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const SESSION_ID = 'session-widget-test';
const USER_ID = 'user-widget-test';
const REGISTERED_TOKEN = 'b'.repeat(64);
const STRANGER_TOKEN = 'c'.repeat(64);

interface MockReq extends EventEmitter {
  method?: string;
  url?: string;
  headers: Record<string, string>;
  destroy: () => void;
}

function makeRequest(opts: { method: string; body?: unknown; authHeader?: string }): MockReq {
  const emitter = new EventEmitter() as MockReq;
  emitter.method = opts.method;
  emitter.url = '/api/widget/navigate';
  emitter.headers = {};
  if (opts.authHeader) {
    emitter.headers['authorization'] = opts.authHeader;
  }
  emitter.destroy = vi.fn();

  // Async-emit body bytes after listeners are attached
  setImmediate(() => {
    if (opts.body !== undefined) {
      emitter.emit('data', Buffer.from(JSON.stringify(opts.body), 'utf8'));
    }
    emitter.emit('end');
  });

  return emitter;
}

interface MockRes {
  statusCode: number;
  body: string;
  headers: Record<string, unknown>;
  writeHead: (status: number, headers?: Record<string, unknown>) => void;
  end: (body?: string) => void;
  setHeader: (name: string, value: unknown) => void;
}

function makeResponse(): MockRes {
  const res: MockRes = {
    statusCode: 0,
    body: '',
    headers: {},
    writeHead(status, headers) {
      this.statusCode = status;
      if (headers) {
        Object.assign(this.headers, headers);
      }
    },
    end(body) {
      if (body !== undefined) {
        this.body = body;
      }
    },
    setHeader(name, value) {
      this.headers[name] = value;
    },
  };
  return res;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('handleWidgetNavigate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tokenLookupRows.mockReturnValue([]);
    participantRows.mockReturnValue([{ sessionId: 'participant-row' }]);
    privacySessionRows.mockReturnValue([
      { id: SESSION_ID, createdByUserId: 'session-host', isPublic: true, boardPath: 'kilter/1/1/1/40' },
    ]);
    resourceGrantRows.mockReturnValue([]);
    resourcePrivacyRows.mockReturnValue([]);
    getSessionByIdMock.mockResolvedValue({ status: 'active', endedAt: null });
    getQueueStateMock.mockResolvedValue({
      queue: [
        { uuid: 'q1', climb: { uuid: 'c1' } },
        { uuid: 'q2', climb: { uuid: 'c2' } },
      ],
      currentClimbQueueItem: { uuid: 'q1', climb: { uuid: 'c1' } },
    });
    __resetWidgetRateLimitForTests();
  });

  it('returns 410 without navigating when the session has ended (stale token)', async () => {
    tokenLookupRows.mockReturnValue([{ sessionId: SESSION_ID, userId: USER_ID }]);
    getSessionByIdMock.mockResolvedValue({ status: 'ended', endedAt: new Date('2026-01-01T00:00:00Z') });
    const req = makeRequest({
      method: 'POST',
      authHeader: `Bearer ${REGISTERED_TOKEN}`,
      body: { sessionId: SESSION_ID, action: 'next', currentIndex: 0 },
    });
    const res = makeResponse();
    await handleWidgetNavigate(req as unknown as IncomingMessage, res as unknown as ServerResponse);

    expect(res.statusCode).toBe(410);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('returns 403 without navigating when the token user is not a participant', async () => {
    tokenLookupRows.mockReturnValue([{ sessionId: SESSION_ID, userId: USER_ID }]);
    participantRows.mockReturnValue([]); // token row exists, but no participant record
    const req = makeRequest({
      method: 'POST',
      authHeader: `Bearer ${REGISTERED_TOKEN}`,
      body: { sessionId: SESSION_ID, action: 'next', currentIndex: 0 },
    });
    const res = makeResponse();
    await handleWidgetNavigate(req as unknown as IncomingMessage, res as unknown as ServerResponse);

    expect(res.statusCode).toBe(403);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('returns 401 when Authorization header is missing', async () => {
    const req = makeRequest({
      method: 'POST',
      body: { sessionId: SESSION_ID, action: 'next', currentIndex: 0 },
    });
    const res = makeResponse();
    await handleWidgetNavigate(req as unknown as IncomingMessage, res as unknown as ServerResponse);

    expect(res.statusCode).toBe(401);
    const parsed = JSON.parse(res.body) as { success: boolean };
    expect(parsed.success).toBe(false);
  });

  it('returns 401 when bearer token is not in the table at all', async () => {
    tokenLookupRows.mockReturnValue([]); // no matching row
    const req = makeRequest({
      method: 'POST',
      authHeader: `Bearer ${STRANGER_TOKEN}`,
      body: { sessionId: SESSION_ID, action: 'next', currentIndex: 0 },
    });
    const res = makeResponse();
    await handleWidgetNavigate(req as unknown as IncomingMessage, res as unknown as ServerResponse);

    expect(res.statusCode).toBe(401);
  });

  it('returns 410 when bearer token is bound to a different sessionId', async () => {
    // Token exists in the DB but is bound to a different session — signal
    // the widget to re-register rather than silently 401.
    tokenLookupRows.mockReturnValue([{ sessionId: 'session-other', userId: USER_ID }]);
    const req = makeRequest({
      method: 'POST',
      authHeader: `Bearer ${REGISTERED_TOKEN}`,
      body: { sessionId: SESSION_ID, action: 'next', currentIndex: 0 },
    });
    const res = makeResponse();
    await handleWidgetNavigate(req as unknown as IncomingMessage, res as unknown as ServerResponse);

    expect(res.statusCode).toBe(410);
    const parsed = JSON.parse(res.body) as { success: boolean; error: string };
    expect(parsed.success).toBe(false);
    expect(parsed.error).toContain('re-register');
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(trackLiveActivityWidgetNavigationMock).toHaveBeenCalledWith({
      sessionId: SESSION_ID,
      action: 'next',
      outcome: 'wrong_session',
      statusCode: 410,
      boundSessionId: 'session-other',
    });
  });

  it('returns 200 when bearer token is registered for sessionId', async () => {
    tokenLookupRows.mockReturnValue([{ sessionId: SESSION_ID, userId: USER_ID }]);
    const req = makeRequest({
      method: 'POST',
      authHeader: `Bearer ${REGISTERED_TOKEN}`,
      body: { sessionId: SESSION_ID, action: 'next', currentIndex: 0 },
    });
    const res = makeResponse();
    await handleWidgetNavigate(req as unknown as IncomingMessage, res as unknown as ServerResponse);

    expect(res.statusCode).toBe(200);
    const parsed = JSON.parse(res.body) as { success: boolean };
    expect(parsed.success).toBe(true);
    expect(mockNavigate).toHaveBeenCalledOnce();
    expect(trackLiveActivityWidgetNavigationMock).toHaveBeenCalledWith({
      sessionId: SESSION_ID,
      action: 'next',
      outcome: 'success',
      statusCode: 200,
      queueLength: 2,
      serverCurrentIndex: 0,
      targetIndex: 1,
    });
  });

  // The climber's own Lock Screen Next: the event names their account as the
  // mover (the participant id their phone joined as), so their phone never
  // reads the step as a crewmate's put-up and ends its keep-lighting window.
  it("names the token's account as the mover, as the participant its phone joined as", async () => {
    tokenLookupRows.mockReturnValue([{ sessionId: SESSION_ID, userId: USER_ID }]);
    const req = makeRequest({
      method: 'POST',
      authHeader: `Bearer ${REGISTERED_TOKEN}`,
      body: { sessionId: SESSION_ID, action: 'next', currentIndex: 0 },
    });
    await handleWidgetNavigate(req as unknown as IncomingMessage, makeResponse() as unknown as ServerResponse);
    const mover = mockNavigate.mock.calls[0]?.[6];
    expect(mover).toBe(sessionParticipantId(SESSION_ID, USER_ID));
    expect(mover).toEqual(expect.any(String));
  });

  it('refuses a revoked session grant even when the token user remains a durable participant', async () => {
    tokenLookupRows.mockReturnValue([{ sessionId: SESSION_ID, userId: USER_ID }]);
    resourceGrantRows.mockReturnValue([{ status: 'revoked' }]);
    const req = makeRequest({
      method: 'POST',
      authHeader: `Bearer ${REGISTERED_TOKEN}`,
      body: { sessionId: SESSION_ID, action: 'next', currentIndex: 0 },
    });
    const res = makeResponse();
    await handleWidgetNavigate(req as unknown as IncomingMessage, res as unknown as ServerResponse);
    expect(res.statusCode).toBe(403);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('refuses a legacy anonymous token for an invite-only session', async () => {
    tokenLookupRows.mockReturnValue([{ sessionId: SESSION_ID, userId: null }]);
    privacySessionRows.mockReturnValue([
      { id: SESSION_ID, createdByUserId: 'session-host', isPublic: false, boardPath: 'kilter/1/1/1/40' },
    ]);
    // A legacy private session is unlisted and its link still drives it; only an
    // explicit invite-only audience shuts out a token with no account behind it.
    resourcePrivacyRows.mockReturnValue([{ audience: 'invite_only' }]);
    const req = makeRequest({
      method: 'POST',
      authHeader: `Bearer ${REGISTERED_TOKEN}`,
      body: { sessionId: SESSION_ID, action: 'next', currentIndex: 0 },
    });
    const res = makeResponse();
    await handleWidgetNavigate(req as unknown as IncomingMessage, res as unknown as ServerResponse);
    expect(res.statusCode).toBe(403);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('navigates a public session with a legacy anonymous token, attributing via the gap path', async () => {
    // Public resource access permits this legacy token. With no bound userId,
    // analytics uses the attribution-gap path.
    tokenLookupRows.mockReturnValue([{ sessionId: SESSION_ID, userId: null }]);
    const req = makeRequest({
      method: 'POST',
      authHeader: `Bearer ${REGISTERED_TOKEN}`,
      body: { sessionId: SESSION_ID, action: 'next', currentIndex: 0 },
    });
    const res = makeResponse();
    await handleWidgetNavigate(req as unknown as IncomingMessage, res as unknown as ServerResponse);

    expect(res.statusCode).toBe(200);
    expect(mockNavigate).toHaveBeenCalledOnce();
    // No account behind the token: the step names nobody, as before.
    expect(mockNavigate.mock.calls[0]?.[6]).toBeNull();
    expect(trackLiveActivityWidgetNavigationMock).not.toHaveBeenCalled();
    expect(trackLiveActivityWidgetNavigationAttributionGapMock).toHaveBeenCalledWith({
      sessionId: SESSION_ID,
      action: 'next',
      outcome: 'success',
      statusCode: 200,
      reason: 'missing_user_id',
      queueLength: 2,
      serverCurrentIndex: 0,
      targetIndex: 1,
    });
  });

  it('outside QUEUE_NOW_SLOT_PERCENT, wraps previous navigation from the first queue item to the last item', async () => {
    tokenLookupRows.mockReturnValue([{ sessionId: SESSION_ID, userId: USER_ID }]);

    const req = makeRequest({
      method: 'POST',
      authHeader: `Bearer ${REGISTERED_TOKEN}`,
      body: { sessionId: SESSION_ID, action: 'previous', currentIndex: 0 },
    });
    const res = makeResponse();
    await handleWidgetNavigate(req as unknown as IncomingMessage, res as unknown as ServerResponse);

    expect(res.statusCode).toBe(200);
    expect(mockNavigate).toHaveBeenCalledWith(
      SESSION_ID,
      1,
      mockedRoomManager,
      mockedPubsub,
      undefined,
      'widget-navigate',
      sessionParticipantId(SESSION_ID, USER_ID),
    );
    expect(trackLiveActivityWidgetNavigationMock).toHaveBeenCalledWith({
      sessionId: SESSION_ID,
      action: 'previous',
      outcome: 'success',
      statusCode: 200,
      queueLength: 2,
      serverCurrentIndex: 0,
      targetIndex: 1,
    });
  });

  describe('F3: inside QUEUE_NOW_SLOT_PERCENT', () => {
    const previousPercent = process.env.QUEUE_NOW_SLOT_PERCENT;
    beforeEach(() => {
      process.env.QUEUE_NOW_SLOT_PERCENT = '100';
    });
    afterEach(() => {
      if (previousPercent === undefined) {
        delete process.env.QUEUE_NOW_SLOT_PERCENT;
      } else {
        process.env.QUEUE_NOW_SLOT_PERCENT = previousPercent;
      }
    });

    it('stops Previous at the start of the queue instead of wrapping to the last climb', async () => {
      tokenLookupRows.mockReturnValue([{ sessionId: SESSION_ID, userId: USER_ID }]);
      const req = makeRequest({
        method: 'POST',
        authHeader: `Bearer ${REGISTERED_TOKEN}`,
        body: { sessionId: SESSION_ID, action: 'previous', currentIndex: 0 },
      });
      const res = makeResponse();
      await handleWidgetNavigate(req as unknown as IncomingMessage, res as unknown as ServerResponse);

      expect(res.statusCode).toBe(409);
      expect(mockNavigate).not.toHaveBeenCalled();
      expect(trackLiveActivityWidgetNavigationMock).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: 'target_out_of_bounds', targetIndex: -1 }),
      );
    });

    it('stops Next at the end of Up next instead of spilling History', async () => {
      tokenLookupRows.mockReturnValue([{ sessionId: SESSION_ID, userId: USER_ID }]);
      getQueueStateMock.mockResolvedValue({
        queue: [
          { uuid: 'q1', climb: { uuid: 'c1' } },
          { uuid: 'q2', climb: { uuid: 'c2' } },
        ],
        currentClimbQueueItem: { uuid: 'q2', climb: { uuid: 'c2' } },
      });
      const req = makeRequest({
        method: 'POST',
        authHeader: `Bearer ${REGISTERED_TOKEN}`,
        body: { sessionId: SESSION_ID, action: 'next', currentIndex: 1 },
      });
      const res = makeResponse();
      await handleWidgetNavigate(req as unknown as IncomingMessage, res as unknown as ServerResponse);

      expect(res.statusCode).toBe(409);
      expect(mockNavigate).not.toHaveBeenCalled();
    });
  });

  it('with nothing current, Next goes to queue[historyCount] (the head of Up next), not past it', async () => {
    tokenLookupRows.mockReturnValue([{ sessionId: SESSION_ID, userId: USER_ID }]);
    getQueueStateMock.mockResolvedValue({
      queue: [
        { uuid: 'q1', climb: { uuid: 'c1' } },
        { uuid: 'q2', climb: { uuid: 'c2' } },
        { uuid: 'q3', climb: { uuid: 'c3' } },
      ],
      currentClimbQueueItem: null,
      historyCount: 1,
    });
    const req = makeRequest({
      method: 'POST',
      authHeader: `Bearer ${REGISTERED_TOKEN}`,
      body: { sessionId: SESSION_ID, action: 'next', currentIndex: 0 },
    });
    const res = makeResponse();
    await handleWidgetNavigate(req as unknown as IncomingMessage, res as unknown as ServerResponse);

    expect(res.statusCode).toBe(200);
    expect(mockNavigate).toHaveBeenCalledWith(
      SESSION_ID,
      1,
      mockedRoomManager,
      mockedPubsub,
      undefined,
      'widget-navigate',
      sessionParticipantId(SESSION_ID, USER_ID),
    );
  });

  it('returns 429 once the per-session token bucket is exhausted', async () => {
    tokenLookupRows.mockReturnValue([{ sessionId: SESSION_ID, userId: USER_ID }]);

    // Bucket capacity is 2 — first two requests allowed, third returns 429.
    for (let i = 0; i < 2; i++) {
      const req = makeRequest({
        method: 'POST',
        authHeader: `Bearer ${REGISTERED_TOKEN}`,
        body: { sessionId: SESSION_ID, action: 'next', currentIndex: 0 },
      });
      const res = makeResponse();
      await handleWidgetNavigate(req as unknown as IncomingMessage, res as unknown as ServerResponse);
      expect(res.statusCode).toBe(200);
    }

    const req3 = makeRequest({
      method: 'POST',
      authHeader: `Bearer ${REGISTERED_TOKEN}`,
      body: { sessionId: SESSION_ID, action: 'next', currentIndex: 0 },
    });
    const res3 = makeResponse();
    await handleWidgetNavigate(req3 as unknown as IncomingMessage, res3 as unknown as ServerResponse);

    expect(res3.statusCode).toBe(429);
    expect(trackLiveActivityWidgetNavigationMock).toHaveBeenLastCalledWith({
      sessionId: SESSION_ID,
      action: 'next',
      outcome: 'rate_limited',
      statusCode: 429,
    });
  });

  it('returns 409 and tracks when the registered widget navigates an empty queue', async () => {
    tokenLookupRows.mockReturnValue([{ sessionId: SESSION_ID, userId: USER_ID }]);
    getQueueStateMock.mockResolvedValue({
      queue: [],
      currentClimbQueueItem: null,
    });

    const req = makeRequest({
      method: 'POST',
      authHeader: `Bearer ${REGISTERED_TOKEN}`,
      body: { sessionId: SESSION_ID, action: 'previous', currentIndex: 0 },
    });
    const res = makeResponse();
    await handleWidgetNavigate(req as unknown as IncomingMessage, res as unknown as ServerResponse);

    expect(res.statusCode).toBe(409);
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(trackLiveActivityWidgetNavigationMock).toHaveBeenCalledWith({
      sessionId: SESSION_ID,
      action: 'previous',
      outcome: 'queue_empty',
      statusCode: 409,
      queueLength: 0,
    });
  });

  it('returns 409 and tracks target_out_of_bounds when navigation returns null', async () => {
    tokenLookupRows.mockReturnValue([{ sessionId: SESSION_ID, userId: USER_ID }]);
    mockNavigate.mockResolvedValueOnce(null);

    const req = makeRequest({
      method: 'POST',
      authHeader: `Bearer ${REGISTERED_TOKEN}`,
      body: { sessionId: SESSION_ID, action: 'previous', currentIndex: 0 },
    });
    const res = makeResponse();
    await handleWidgetNavigate(req as unknown as IncomingMessage, res as unknown as ServerResponse);

    expect(res.statusCode).toBe(409);
    const parsed = JSON.parse(res.body) as { success: boolean; error: string };
    expect(parsed.success).toBe(false);
    expect(parsed.error).toContain('Target index out of bounds');
    expect(trackLiveActivityWidgetNavigationMock).toHaveBeenCalledWith({
      sessionId: SESSION_ID,
      action: 'previous',
      outcome: 'target_out_of_bounds',
      statusCode: 409,
      queueLength: 2,
      serverCurrentIndex: 0,
      targetIndex: 1,
    });
  });

  it('returns 500 and tracks error when queue navigation throws', async () => {
    tokenLookupRows.mockReturnValue([{ sessionId: SESSION_ID, userId: USER_ID }]);
    mockNavigate.mockRejectedValueOnce(new Error('navigation exploded'));

    const req = makeRequest({
      method: 'POST',
      authHeader: `Bearer ${REGISTERED_TOKEN}`,
      body: { sessionId: SESSION_ID, action: 'next', currentIndex: 0 },
    });
    const res = makeResponse();
    await handleWidgetNavigate(req as unknown as IncomingMessage, res as unknown as ServerResponse);

    expect(res.statusCode).toBe(500);
    const parsed = JSON.parse(res.body) as { success: boolean; error: string };
    expect(parsed.success).toBe(false);
    // Error detail stays in server logs; the 500 body returns a generic
    // message so internal state (DB strings, schema hints) can't leak to the
    // iOS widget. See handlers/widget-navigate.ts catch block.
    expect(parsed.error).toBe('Internal server error');
    expect(trackLiveActivityWidgetNavigationMock).toHaveBeenCalledWith({
      sessionId: SESSION_ID,
      action: 'next',
      outcome: 'error',
      statusCode: 500,
    });
  });

  it('returns 405 for non-POST methods', async () => {
    const req = makeRequest({ method: 'GET' });
    const res = makeResponse();
    await handleWidgetNavigate(req as unknown as IncomingMessage, res as unknown as ServerResponse);
    expect(res.statusCode).toBe(405);
  });
});
